import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { projectView, rawQueryOf } from '@/lib/views/project';

/**
 * Everything the project page shows, in one request (lib/views/project.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}?view=all&q=&stage=&page=&f0=&f1=...
 */
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await projectView({ repo: ctx.repo, user: ctx.user, project, role }, rawQueryOf(new URL(req.url).searchParams)));
});
