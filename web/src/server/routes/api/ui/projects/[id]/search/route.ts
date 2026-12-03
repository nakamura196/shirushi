import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { searchView } from '@/lib/views/search';

/**
 * Everything the search page loads, in one request (lib/views/search.ts).
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/search?q=&text=&kind=&provenance=&source=&approved=
 * The query parameters only set `initial` (the starting filter); the search itself is /api/v1.
 */
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  return jsonResponse(await searchView({ repo: ctx.repo, user: ctx.user, project, role }, sp));
});
