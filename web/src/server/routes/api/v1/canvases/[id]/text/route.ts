import { HttpError, jsonResponse, readJson, requireCanvasRole, withAuth } from '@/lib/api-route';
import { charsToText, isTextStale } from '@/domain/text';

/**
 * コマ 1 枚の翻刻テキスト (docs/TEXT_LAYER.md、docs/COLLABORATION.md §4)。
 *
 * **char 層 (chars) が正で、ここはその横に並ぶ追加レイヤー。**
 * char → text の生成 (読み順に連結) は提供するが、**text → char の書き戻しはしない**。
 * 双方向に同期させると、片方を直した時にもう片方が壊れる典型的な事故になる。
 * どちらを正とするかは未決なので、後からどちらにも倒せる形に留めてある。
 *
 *   GET /api/v1/canvases/{id}/text          保存済みの本文
 *   GET /api/v1/canvases/{id}/text?draft=1  chars から組んだ下書き (保存しない)
 *   PUT /api/v1/canvases/{id}/text          本文を保存
 */

/** 本文の上限。D1 の 1 列は 2 MB だが、1 コマ分の翻刻としては十分に余る長さ。 */
const MAX_BODY = 100_000;

/**
 * 保存済みの本文と、char 層とのずれ。
 *
 * `draft=1` を付けると、保存されている本文には触らずに chars から組んだ下書きを返す。
 * **生成を GET に置いてあるのは、見てから保存するかを決められるようにするため。**
 * 生成が即上書きだと、人が書いた本文を「下書きを見るだけ」のつもりで消せてしまう。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'viewer');

  const text = await ctx.repo.findCanvasText(id);
  const wantDraft = new URL(req.url).searchParams.get('draft') === '1';

  const draft = wantDraft
    ? charsToText(await ctx.repo.listChars(id))
    : null;

  return jsonResponse({
    text,
    draft,
    canvasRevision: canvas.revision,
    /** 下書きを組んだ後に char 層が進んだか。**追随はしない** (人が直した本文が消えるため) */
    stale: isTextStale(text, canvas.revision),
  });
});

/**
 * 本文を保存する。
 *
 * body:
 *   body?: string        本文。省略して fromChars=true なら chars から組む
 *   fromChars?: boolean  chars から組んだ下書きをそのまま保存する (origin=generated)
 *   revision?: number    読み込んだ時の版。**渡すと上書き事故を止められる** (不一致なら 409)
 *
 * `revision` を必須にしていないのは、CLI からの一括投入のように後勝ちで構わない
 * 経路があるため。画面からは必ず渡すこと。
 */
export const PUT = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');
  const input = await readJson(req);

  const fromChars = input.fromChars === true;
  if (!fromChars && typeof input.body !== 'string') {
    throw new HttpError(400, 'body は文字列です (fromChars: true なら省略できます)');
  }

  // 生成は読み順に連結するだけ。**改行は入らない** — chars が行構造を持っていないため
  // (docs/TEXT_LAYER.md の未決事項)。
  const generated = fromChars ? charsToText(await ctx.repo.listChars(id)) : null;
  const body = generated ? generated.body : (input.body as string);

  if (body.length > MAX_BODY) {
    throw new HttpError(400, `本文が長すぎます (${MAX_BODY} 文字まで)`);
  }

  const expectedRevision =
    typeof input.revision === 'number' && Number.isFinite(input.revision)
      ? Math.round(input.revision)
      : null;

  const before = await ctx.repo.findCanvasText(id);

  const result = await ctx.repo.saveCanvasText(
    id,
    canvas.projectId,
    {
      body,
      origin: generated ? 'generated' : 'manual',
      // 生成でない本文に char 層の版を刻まない。刻むと「char 層と一致しているはず」の
      // 意味になってしまい、isTextStale が嘘の警告を出す。
      charRevision: generated ? canvas.revision : (before?.charRevision ?? null),
      expectedRevision,
    },
    ctx.user.id,
  );

  if (!result.ok) {
    return jsonResponse(
      {
        error: '読み込んだ後に他の人がこのコマの翻刻を保存しました。取り込んでから保存し直してください',
        text: result.text,
      },
      409,
    );
  }

  // 本文は丸ごと 1 個の値なので、前後をそのまま残す。文字単位の履歴 (char.edit) と
  // 違って差分は取れないが、**巻き戻せることの方が優先**。
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: id,
      kind: 'text.edit',
      before: before ? { body: before.body, revision: before.revision } : null,
      after: {
        body: result.text.body,
        revision: result.text.revision,
        origin: result.text.origin,
        ...(generated ? { nChars: generated.nChars, nUnread: generated.nUnread } : {}),
      },
    },
  ]);

  return jsonResponse({ text: result.text, generated });
});
