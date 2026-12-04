import { HttpError, jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';
import { getVisibleHold } from '@/lib/views/holds';

/**
 * One hold with its replies and how it was settled, plus the row's box and the page image.
 *
 *   GET /api/v1/projects/{id}/holds/{holdId}
 *
 * 404 when `holdId` is not a hold in the project (a reply, a plain comment, another project's hold).
 * Public projects show it to logged-in outsiders with worker names hidden, like the list.
 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id, holdId } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  const hold = await getVisibleHold({ repo: ctx.repo, user: ctx.user, project, role }, holdId);
  if (!hold) throw new HttpError(404, '保留が見つかりません');
  return jsonResponse({ hold });
});
