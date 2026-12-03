import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { kouiAdminView } from '@/lib/views/koui-admin';

/**
 * Everything the koui admin page shows (owner only; 404 for a project that is not a koui project).
 * For the app's own pages only: not in OpenAPI (lib/views/koui-admin.ts).
 *
 *   GET /api/ui/projects/{id}/koui-admin
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'owner');
  return jsonResponse(await kouiAdminView({ repo: ctx.repo, user: ctx.user, project, role }));
});
