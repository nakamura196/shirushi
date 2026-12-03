import { CharAttrsError, parseCharAttrsPatch } from '@/domain/charAttrs';
import { HttpError, jsonResponse, readJson, requireBox, requireCanvasRole, withAuth } from '@/lib/api-route';
import { PROVENANCES, type Provenance } from '@/storage/types';

/**
 * 文字を 1 つ足す (エディタで矩形を描いた時)。人が引いた矩形なので既定は fixed 扱い。
 *
 * **`provenance` 以下の任意項目は、取り消し (C1) が消した文字を元の姿で戻すためだけの
 * 拡張。** 手描きの通常経路ではどれも渡らないので、既定の挙動 (fixed / auto_text は
 * provenance から決める) は変わらない。渡された時は、そのまま `auto_*` に入れる —
 * `updateChar` と違ってこれは INSERT なので、上書きしても「後から人が直しても機械の
 * 値は動かない」という不変条件を壊さない (docs/DATA_MODEL.md の auto_text の節)。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  // 消した字を戻す時の項目の値。形は PATCH と同じ規則で検証し、null / 空は「無し」。
  let attrs: Record<string, string> | undefined;
  if (body.attrs !== undefined && body.attrs !== null) {
    try {
      const p = parseCharAttrsPatch(body.attrs, project.fields?.char ?? []);
      attrs = Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => e[1] !== null));
    } catch (e) {
      if (e instanceof CharAttrsError) throw new HttpError(400, e.message);
      throw e;
    }
  }

  let provenance: Provenance = 'fixed';
  if (body.provenance !== undefined) {
    if (typeof body.provenance !== 'string' || !PROVENANCES.includes(body.provenance as Provenance)) {
      throw new HttpError(400, 'provenance の値が不正です');
    }
    provenance = body.provenance as Provenance;
  }

  const char = await ctx.repo.addChar(
    id,
    {
      b: requireBox(body.b, 'b'),
      text: typeof body.t === 'string' ? body.t : '',
      readingOrder: typeof body.o === 'number' ? Math.round(body.o) : 0,
      provenance,
      detScore: typeof body.detScore === 'number' ? body.detScore : undefined,
      recScore: typeof body.recScore === 'number' ? body.recScore : undefined,
      autoText: typeof body.autoText === 'string' || body.autoText === null ? body.autoText : undefined,
      autoB: Array.isArray(body.autoB) ? requireBox(body.autoB, 'autoB') : undefined,
      attrs,
    },
    ctx.user.id,
  );
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    { canvasId: id, kind: 'char.add', refId: char.id, after: { b: char.b, t: char.text } },
  ]);
  return jsonResponse({ char }, 201);
});

/**
 * 機械が付けた文字をまとめて消す (エディタの「自動の文字をすべて削除」)。
 *
 * 自動で探した後、取り消し忘れて結果が残ったままになることがある。その片付け用。
 * **人手で fixed / rejected にした文字は残す** (再推論の一括置換と同じ線引き)。
 * 花押には触らない。
 *
 * 一括で消すので、PUT /annotations と同じく**直前に控えを取る**
 * (docs/COLLABORATION.md §1.2)。応答の `snapshotId` を
 * POST /canvases/{id}/snapshots/{snapshotId} に渡せば元に戻る。
 */
export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');

  const snapshot = await ctx.repo.takeSnapshot(id, 'infer', ctx.user.id);
  const result = await ctx.repo.clearMachineChars(id, ctx.user.id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    ...(snapshot
      ? [
          {
            canvasId: id,
            kind: 'canvas.snapshot' as const,
            refId: snapshot.id,
            after: { kind: 'infer', chars: snapshot.nChars, kaos: snapshot.nKaos },
          },
        ]
      : []),
    { canvasId: id, kind: 'canvas.clear' as const, after: result },
  ]);
  return jsonResponse({
    ...result,
    ...(snapshot ? { snapshotId: snapshot.id } : { snapshotId: null, undoable: false }),
  });
});

/**
 * 複数の字の項目 (chars.attrs) をまとめて直す。編集画面の「N 字にまとめて入れる」。
 *
 * body: `{ ids: string[], attrs: { 項目名: 値 | null } }` — 全部の字へ同じ変更を重ねる。
 * 値が null か空ならその項目を消す。**値が変わらない字には書かない**ので、応答の
 * `chars` は実際に変わった字だけ。1 字でもこのコマの字でない ID があれば 400 で、何も書かない。
 *
 * provenance は動かさない（項目を付けても読みを確かめたことにはならない）。
 * 履歴は変わった字ごとに 1 件 (`char.attrs`)。
 */
export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  const MAX_IDS = 500;
  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.some((x) => typeof x !== 'string' || !x)) {
    throw new HttpError(400, 'ids は字の ID の配列（1 件以上）です');
  }
  if (body.ids.length > MAX_IDS) throw new HttpError(400, `ids は ${MAX_IDS} 件までです`);
  const charFields = project.fields?.char ?? [];
  let patch;
  try {
    patch = parseCharAttrsPatch(body.attrs, charFields);
  } catch (e) {
    if (e instanceof CharAttrsError) throw new HttpError(400, e.message);
    throw e;
  }

  const res = await ctx.repo.updateCharAttrs(id, body.ids as string[], patch, charFields, ctx.user.id);
  if (!res) throw new HttpError(400, 'このコマの字ではない ID が含まれています');

  if (res.changed.length > 0) {
    await ctx.repo.logActivity(
      canvas.projectId,
      ctx.user.id,
      res.changed.map((c) => ({
        canvasId: id,
        kind: 'char.attrs' as const,
        refId: c.after.id,
        before: { a: c.before.attrs },
        after: { a: c.after.attrs },
      })),
    );
  }
  return jsonResponse({ chars: res.changed.map((c) => c.after) });
});
