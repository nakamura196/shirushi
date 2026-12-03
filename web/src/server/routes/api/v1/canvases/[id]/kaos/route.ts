import { CharAttrsError, parseCharAttrsPatch } from '@/domain/charAttrs';
import {
  HttpError,
  machineOf,
  jsonResponse,
  readJson,
  requireBox,
  requireCanvasRole,
  withAuth,
} from '@/lib/api-route';
import { PROVENANCES, type KaoInput, type Provenance } from '@/storage/types';

/**
 * 花押を 1 つ足す (エディタで手動で矩形を描いた時)。
 *
 * 自動検出の結果を入れる時は PUT (一括置換) を使う。
 * 学習の材料 (確定花押を正例、草名・影字をハードネガティブ) はここに溜まっていく。
 *
 * **`provenance` 以下の任意項目は、取り消し (C1) が消した花押を元の姿で戻すためだけの
 * 拡張。** `web/src/app/api/v1/canvases/[id]/chars/route.ts` の POST と同じ考え方。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  // 消した領域を戻す時の項目の値。形は PATCH と同じ規則で検証し、null / 空は「無し」。
  let attrs: Record<string, string> | undefined;
  if (body.attrs !== undefined && body.attrs !== null) {
    try {
      const p = parseCharAttrsPatch(body.attrs, project.fields?.region ?? []);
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

  const input: KaoInput = {
    b: requireBox(body.b, 'b'),
    person: typeof body.p === 'string' ? body.p : '',
    personId: typeof body.pid === 'string' ? body.pid : null,
    provenance,
    detScore: typeof body.detScore === 'number' ? body.detScore : undefined,
    note: typeof body.note === 'string' || body.note === null ? body.note : undefined,
    autoPerson:
      typeof body.autoPerson === 'string' || body.autoPerson === null ? body.autoPerson : undefined,
    autoB: Array.isArray(body.autoB) ? requireBox(body.autoB, 'autoB') : undefined,
    machine: machineOf(body.machine),
    attrs,
  };

  const kao = await ctx.repo.addKao(id, input, ctx.user.id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    { canvasId: id, kind: 'kao.add', refId: kao.id, after: { b: kao.b, p: kao.person } },
  ]);
  return jsonResponse({ kao }, 201);
});

/**
 * 花押検出の結果を一括で反映する (ブラウザ内推論の保存先)。
 *
 * 機械が付けた花押 (auto) だけを差し替え、**人手で fixed / rejected にしたものは残す**。
 * rejected (草名・影字) は再学習のハードネガティブなので、再検出で消すと復元できない。
 *
 * body: { kaos: [{ b:[x1,y1,x2,y2], s }], detector }
 */
export const PUT = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  const raw = Array.isArray(body.kaos) ? body.kaos : [];
  if (raw.length > 2000) {
    throw new HttpError(400, '一度に投入できる花押が多すぎます');
  }
  const kaos: KaoInput[] = raw.map((r: unknown, i: number) => {
    const k = r as Record<string, unknown>;
    return {
      b: requireBox(k.b, `kaos[${i}]`),
      person: '',
      detScore: typeof k.s === 'number' ? k.s : 1,
      provenance: 'auto',
    };
  });

  // 一括置換の前に控えを取る (docs/COLLABORATION.md §1.2)。
  const snapshot = await ctx.repo.takeSnapshot(id, 'infer', ctx.user.id);
  const result = await ctx.repo.replaceMachineKaos(id, kaos, ctx.user.id);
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
    {
      canvasId: id,
      kind: 'canvas.infer' as const,
      after: { ...result, detector: typeof body.detector === 'string' ? body.detector : 'unknown' },
    },
  ]);
  return jsonResponse({
    ...result,
    ...(snapshot ? { snapshotId: snapshot.id } : { snapshotId: null, undoable: false }),
  });
});

/**
 * 複数の領域の項目 (kaos.attrs) をまとめて直す。`PATCH /canvases/{id}/chars` の領域版。
 *
 * body: `{ ids: string[], attrs: { 項目名: 値 | null } }` — 全部の領域へ同じ変更を重ねる。
 * 値が null か空ならその項目を消す。**値が変わらない領域には書かない**ので、応答の
 * `kaos` は実際に変わった領域だけ。1 件でもこのコマの領域でない ID があれば 400 で、何も書かない。
 *
 * provenance は動かさない。項目の定義は `fields.region`。履歴は変わった領域ごとに 1 件 (`kao.attrs`)。
 */
export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  const MAX_IDS = 500;
  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.some((x) => typeof x !== 'string' || !x)) {
    throw new HttpError(400, 'ids は領域の ID の配列（1 件以上）です');
  }
  if (body.ids.length > MAX_IDS) throw new HttpError(400, `ids は ${MAX_IDS} 件までです`);
  const regionFields = project.fields?.region ?? [];
  let patch;
  try {
    patch = parseCharAttrsPatch(body.attrs, regionFields);
  } catch (e) {
    if (e instanceof CharAttrsError) throw new HttpError(400, e.message);
    throw e;
  }

  const res = await ctx.repo.updateKaoAttrs(id, body.ids as string[], patch, regionFields, ctx.user.id);
  if (!res) throw new HttpError(400, 'このコマの領域ではない ID が含まれています');

  if (res.changed.length > 0) {
    await ctx.repo.logActivity(
      canvas.projectId,
      ctx.user.id,
      res.changed.map((c) => ({
        canvasId: id,
        kind: 'kao.attrs' as const,
        refId: c.after.id,
        before: { a: c.before.attrs },
        after: { a: c.after.attrs },
      })),
    );
  }
  return jsonResponse({ kaos: res.changed.map((c) => c.after) });
});
