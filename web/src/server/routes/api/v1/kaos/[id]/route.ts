import {
  HttpError,
  jsonResponse,
  readJson,
  requireBox,
  requireCanvasRole,
  withAuth,
} from '@/lib/api-route';

/**
 * 花押 1 件の修正。
 *
 * `reject` を渡すと「これは花押ではない」判定になる。**削除ではない。**
 * 実データでの検証では誤検出 111 件の主因が草名 (自筆草書署名) と影字 (紙背への裏写り)
 * という系統的なものだった。理由付きで残しておけば、そのまま検出器のハードネガティブに
 * なる。消してしまうと二度と復元できない。
 */
export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const before = await ctx.repo.findKao(id);
  if (!before) throw new HttpError(404, '注記が見つかりません');
  const { canvas } = await requireCanvasRole(ctx, before.canvasId, 'editor');

  const body = await readJson(req);
  const patch: {
    b?: [number, number, number, number];
    person?: string;
    personId?: string | null;
    note?: string | null;
    provenance?: 'fixed' | 'rejected';
  } = {};

  if (body.b !== undefined) patch.b = requireBox(body.b, 'b');
  if (typeof body.p === 'string') patch.person = body.p;
  if (typeof body.pid === 'string') patch.personId = body.pid;
  // 却下をやめるときに理由を消すため (`nt: null`)。これが無いと
  // 「花押ではない」を取り消しても理由だけが残り、書き出しに
  // `st: "fixed"` と `nt: "草名"` が同時に並ぶ。
  if (body.nt === null || typeof body.nt === 'string') patch.note = body.nt || null;

  if (body.reject !== undefined) {
    // 却下: 理由を必ず添える。理由の無い却下は学習データとして使えない。
    const reason = typeof body.reject === 'string' && body.reject ? body.reject : null;
    if (!reason) throw new HttpError(400, 'reject には理由 ("草名" / "影字" など) が必要です');
    patch.provenance = 'rejected';
    patch.note = reason;
  } else {
    patch.provenance = 'fixed';
  }

  const kao = await ctx.repo.updateKao(id, patch, ctx.user.id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: before.canvasId,
      kind: patch.provenance === 'rejected' ? 'kao.reject' : 'kao.edit',
      refId: id,
      before: { b: before.b, p: before.person, st: before.provenance, nt: before.note },
      after: { b: kao?.b, p: kao?.person, st: kao?.provenance, nt: kao?.note },
    },
  ]);
  return jsonResponse({ kao });
});

export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const before = await ctx.repo.findKao(id);
  if (!before) throw new HttpError(404, '注記が見つかりません');
  const { canvas } = await requireCanvasRole(ctx, before.canvasId, 'editor');

  await ctx.repo.deleteKao(id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: before.canvasId,
      kind: 'kao.delete',
      refId: id,
      before: { b: before.b, p: before.person, st: before.provenance, nt: before.note },
    },
  ]);
  return jsonResponse({ ok: true });
});
