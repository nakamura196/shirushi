import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { guidelinesView } from '@/lib/views/guidelines';

/**
 * Everything the guidelines page loads, in one request (lib/views/guidelines.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/guidelines
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await guidelinesView({ repo: ctx.repo, user: ctx.user, project, role }));
});
