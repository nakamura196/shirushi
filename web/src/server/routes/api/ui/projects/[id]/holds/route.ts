import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { holdsView } from '@/lib/views/holds';

/**
 * Everything the past-holds page loads, in one request (lib/views/holds.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/holds
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await holdsView({ repo: ctx.repo, user: ctx.user, project, role }));
});
