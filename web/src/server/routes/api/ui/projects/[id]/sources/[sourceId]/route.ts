import { jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import { rawQueryOf } from '@/lib/views/project';
import { sourceView } from '@/lib/views/source';

/**
 * Everything the source page shows, in one request (lib/views/source.ts). 404 when the source is not in the project.
 * For the app's own pages only: not in OpenAPI, the shape may change with the page.
 *
 *   GET /api/ui/projects/{id}/sources/{sourceId}?page=&view=all
 */
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id, sourceId } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse(
    await sourceView({ repo: ctx.repo, user: ctx.user, project, role }, sourceId, rawQueryOf(new URL(req.url).searchParams)),
  );
});
