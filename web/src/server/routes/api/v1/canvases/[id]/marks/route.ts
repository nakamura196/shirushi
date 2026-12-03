import { HttpError, jsonResponse, readJson, requireCanvasRole, withAuth } from '@/lib/api-route';
import { MARK_KINDS, type MarkKind, type MarkTarget } from '@/storage/types';

/**
 * 注記に付ける印 (docs/COLLABORATION.md §3.3、migration 0011)。
 *
 *   GET  /api/v1/canvases/{id}/marks
 *   POST /api/v1/canvases/{id}/marks  { targetKind, targetId, kind }   ← 付ける / 外す (トグル)
 *
 * **2 種類ある。どちらも「褒める」ではない。**
 *   exemplar（手本）… その字形・花押を見本として残す。並べた時に手本だけ集められる
 *   second  （追認）… 他の人の判断、とくに却下への同意。ダブルチェックの軽い版
 *
 * **点にはしない。表示だけ。** 点にすると相互に押し合う談合が発生し、数が意味を失う。
 * `contributions()` はこの表を一切見ない。
 *
 * 1 人 1 回は DB の主キーで保証している（**印の種類ごと**なので、同じ注記に
 * 手本と追認の両方を付けられる — 意味が違うので排他にしない）。
 */
const TARGETS: readonly string[] = ['char', 'kao', 'canvas'];

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireCanvasRole(ctx, id, 'viewer');
  return jsonResponse({ marks: await ctx.repo.listMarks(id, ctx.user.id) });
});

export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'viewer');
  if (!role) throw new HttpError(403, '印を付けられるのはメンバーだけです');

  const body = await readJson(req);
  const targetKind = body.targetKind as MarkTarget;
  const targetId = typeof body.targetId === 'string' ? body.targetId : '';
  const kind = body.kind as MarkKind;
  if (!TARGETS.includes(targetKind) || !targetId) {
    throw new HttpError(400, 'targetKind (char / kao / canvas) と targetId が必要です');
  }
  if (!MARK_KINDS.includes(kind)) {
    throw new HttpError(400, `kind は ${MARK_KINDS.join(' / ')} のいずれかです`);
  }

  const result = await ctx.repo.toggleMark({
    projectId: canvas.projectId,
    canvasId: id,
    targetKind,
    targetId,
    kind,
    userId: ctx.user.id,
  });
  return jsonResponse(result);
});
