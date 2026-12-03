import { jsonResponse, requireCanvasRole, withOptionalAuth } from '@/lib/api-route';
import { galleryView } from '@/lib/views/gallery';

/**
 * Everything the crop gallery page loads, in one request (lib/views/gallery.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/canvases/{id}/gallery
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project, role } = await requireCanvasRole(ctx, id, 'viewer');
  return jsonResponse(await galleryView({ repo: ctx.repo, user: ctx.user, project, role, canvas }));
});
