import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { addView } from '@/lib/views/add';

/**
 * Everything the add page loads, in one request (lib/views/add.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/add
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'editor');
  return jsonResponse(await addView({ repo: ctx.repo, user: ctx.user, project, role }));
});
