import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { exportView } from '@/lib/views/export';

/**
 * Everything the export page loads, in one request (lib/views/export.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/export
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await exportView({ repo: ctx.repo, user: ctx.user, project, role }));
});
