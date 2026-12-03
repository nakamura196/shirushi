import { jsonResponse, requireCanvasRole, withOptionalAuth } from '@/lib/api-route';
import { canvasView } from '@/lib/views/canvas';

/**
 * Everything the canvas page shows, in one request (lib/views/canvas.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/canvases/{id}
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project, role } = await requireCanvasRole(ctx, id, 'viewer');
  return jsonResponse(await canvasView({ repo: ctx.repo, user: ctx.user, project, role, canvas }));
});
