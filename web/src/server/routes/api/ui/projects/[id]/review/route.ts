import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { reviewView } from '@/lib/views/review';

/**
 * Everything the review page loads, in one request (lib/views/review.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/review
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(await reviewView({ repo: ctx.repo, user: ctx.user, project, role }));
});
