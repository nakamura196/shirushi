/**
 * 頻繁に呼ばれる API の処理の本体。Next の route と、Hono の API の Worker (workers/api)
 * の両方から呼ぶ。Next の起動を待たずに答えられるよう、Next に依存するものを読み込まないこと
 * (読み込んでよいのは lib/api-core・domain・storage/types だけ)。
 *
 *   - 文字 1 件の修正・削除 (エディタ・校異の確認画面の「確」「直す」)
 *   - 校異の確認の頁の「作業中」の札 (5 分ごと)
 *   - 変更の有無 (30 秒ごと)
 */

import { CharAttrsError, parseCharAttrsPatch, type CharAttrsPatch } from '@/domain/charAttrs';
import {
  HttpError,
  jsonResponse,
  readJson,
  requireBox,
  requireCanvasRole,
  type ApiContext,
} from '@/lib/api-core';

/**
 * 文字 1 件の修正。
 *
 * 人が触った時点で provenance は fixed になる — これが再学習の正例になる。
 * 誰がどう直したかは activity に残す。監査のためではなく、
 * **編集履歴そのものが人手検証済みの教師データ**だから。
 *
 * `attrs`（1 字ごとの項目。区分・語彙など）だけを送った時は、**読みを確かめたことには
 * ならないので provenance を動かさない**（fixed は再学習の正例の印）。b / t と一緒に
 * 送られた時は、b / t の側の規則 (fixed) に従い、そのうえで attrs も重ねる。
 */
export async function patchChar(req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const before = await ctx.repo.findChar(id);
  if (!before) throw new HttpError(404, '注記が見つかりません');
  const { canvas, project } = await requireCanvasRole(ctx, before.canvasId, 'editor');

  const body = await readJson(req);
  /*
   * 画面が見ていた読みと出所 (`expect: { t, st }`)。今の値と違えば、他の人が先に変えたので書かずに 409 を返す
   * (後から保存した人が黙って上書きしないため。校異の確認画面が送る)。未指定なら今日までどおり確かめない。
   * 読んでから書くまでの間に別の保存が入る隙は残るが、頁の札 (koui_claims) で人を分けたうえでの守りなので受け入れる。
   */
  const expect = body.expect as { t?: unknown; st?: unknown } | undefined;
  if (expect && typeof expect === 'object' && (expect.t !== before.text || expect.st !== before.provenance)) {
    const by = before.updatedBy ? await ctx.repo.findUser(before.updatedBy) : null;
    return jsonResponse(
      { error: '他の方が先にこの行を変えていました', current: before, updatedByName: by?.name ?? null },
      409,
    );
  }
  const patch: { b?: [number, number, number, number]; text?: string; shownText?: string | null } = {};
  if (body.b !== undefined) patch.b = requireBox(body.b, 'b');
  if (typeof body.t === 'string') patch.text = body.t;
  // 確認前に見せていた読み (migration 0040)。機械の一括処理の後始末で埋める。null で消せる。
  if (typeof body.shownText === 'string' || body.shownText === null) patch.shownText = body.shownText;
  /*
   * 出所を「確かめた (fixed)」以外にする指定。**確認の取り消しのためだけに使う。**
   * 校異の確認画面 (workflow 'koui') で「元に戻す」を押すと、読みを機械の値へ戻し、
   * 出所も取り込んだときの imported / auto へ戻す。未指定なら今日までどおり fixed。
   */
  let st: 'fixed' | 'imported' | 'auto' = 'fixed';
  if (body.st !== undefined) {
    if (body.st !== 'fixed' && body.st !== 'imported' && body.st !== 'auto') {
      throw new HttpError(400, 'st は fixed / imported / auto のいずれかです');
    }
    st = body.st;
  }
  const charFields = project.fields?.char ?? [];
  let attrsPatch: CharAttrsPatch | undefined;
  if (body.attrs !== undefined) {
    try {
      attrsPatch = parseCharAttrsPatch(body.attrs, charFields);
    } catch (e) {
      if (e instanceof CharAttrsError) throw new HttpError(400, e.message);
      throw e;
    }
  }
  if (patch.b === undefined && patch.text === undefined && patch.shownText === undefined && attrsPatch === undefined) {
    throw new HttpError(400, 'b・t・shownText・attrs のどれかが必要です');
  }

  let char = before;
  if (patch.b !== undefined || patch.text !== undefined || patch.shownText !== undefined) {
    // shownText だけの更新は読みを確かめたことにならないので、出所を動かさない。
    const shownOnly = patch.b === undefined && patch.text === undefined;
    char = (await ctx.repo.updateChar(id, { ...patch, provenance: shownOnly ? before.provenance : st }, ctx.user.id)) ?? before;
    await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
      {
        canvasId: before.canvasId,
        kind: patch.b !== undefined && patch.text === undefined ? 'char.move' : 'char.edit',
        refId: id,
        before: { b: before.b, t: before.text, st: before.provenance },
        after: { b: char.b, t: char.text, st: char.provenance },
      },
    ]);
  }
  if (attrsPatch !== undefined) {
    const res = await ctx.repo.updateCharAttrs(before.canvasId, [id], attrsPatch, charFields, ctx.user.id);
    const c = res?.changed[0];
    if (c) {
      char = c.after;
      await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
        {
          canvasId: before.canvasId,
          kind: 'char.attrs',
          refId: id,
          before: { a: c.before.attrs },
          after: { a: c.after.attrs },
        },
      ]);
    }
  }
  return jsonResponse({ char });
}

export async function deleteChar(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const before = await ctx.repo.findChar(id);
  if (!before) throw new HttpError(404, '注記が見つかりません');
  const { canvas } = await requireCanvasRole(ctx, before.canvasId, 'editor');

  await ctx.repo.deleteChar(id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: before.canvasId,
      kind: 'char.delete',
      refId: id,
      before: { b: before.b, t: before.text, st: before.provenance },
    },
  ]);
  return jsonResponse({ ok: true });
}

/**
 * 校異の確認の頁の「作業中」の札 (migrations/0023)。確認画面が、開いたときと数分おきに取る。
 *
 *   POST   { force?: true } … 札を取る。他の人の生きた札があれば取らずに返す (force なら奪う)
 *                             → { mine, holder: { userId, name, claimedAt, ... } }
 *   DELETE                  … 自分の札を外す (頁を離れた・頁を終えた)
 *
 * リアルタイムの共同編集はしない。頁ごとに人を分け、同じ頁に 2 人が入るのを避ける。
 */
async function requireKouiCanvas(ctx: ApiContext, id: string) {
  const r = await requireCanvasRole(ctx, id, 'editor');
  if (r.project.workflow !== 'koui') throw new HttpError(400, '校異の確認のプロジェクトではありません');
  return r;
}

export async function claimKouiPage(req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const { project } = await requireKouiCanvas(ctx, id);
  const body = await readJson(req);
  return jsonResponse(await ctx.repo.claimKouiPage(id, project.id, ctx.user.id, body.force === true));
}

export async function releaseKouiPage(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  await requireKouiCanvas(ctx, id);
  await ctx.repo.releaseKouiPage(id, ctx.user.id);
  return jsonResponse({ ok: true });
}

/**
 * 変更検知。開いているエディタがこれをポーリングして、他の人の編集を取り込む。
 *
 * Firestore の onSnapshot に相当するリアルタイム push は D1 には無いので、
 * yoyaku-board と同じく「整数 1 つと軽いクエリ 1 本」で代替する。
 * 実際の校訂作業では各人が別のコマを触るのが普通なので、これで足りる。
 * 同一コマの同時編集まで詰めるなら、後から Durable Object を足せる。
 */
export async function canvasRevision(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  await requireCanvasRole(ctx, id, 'viewer');
  return jsonResponse({ revision: await ctx.repo.canvasRevision(id) });
}
