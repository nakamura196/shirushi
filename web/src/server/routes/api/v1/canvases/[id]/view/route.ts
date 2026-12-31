import { HttpError, jsonResponse, requireCanvasRole, withAuth } from '@/lib/api-route';

/**
 * Records that the signed-in person has looked at this canvas (canvas_views, migration 0041).
 *
 *   POST /api/v1/canvases/{id}/view
 *
 * The editor sends it once the image has been on screen for a few seconds. Editors and above only: visitors of a
 * public project are not tracked. API keys are refused, because a script that reads a canvas has not looked at it.
 */
export const POST = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');
  if (ctx.via !== 'session') throw new HttpError(403, '閲覧の記録は画面からだけ送れます');
  await ctx.repo.recordCanvasView(canvas.projectId, id, ctx.user.id);
  return jsonResponse({ ok: true });
});
