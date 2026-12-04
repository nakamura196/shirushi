import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { holdDetailView } from '@/lib/views/holds';

/**
 * Everything one hold's page shows, in one request (lib/views/holds.ts). 404 when it is not a hold in the project.
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/holds/{holdId}
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id, holdId } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await holdDetailView({ repo: ctx.repo, user: ctx.user, project, role }, holdId));
});
