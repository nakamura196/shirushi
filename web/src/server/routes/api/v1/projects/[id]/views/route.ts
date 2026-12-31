import { jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * Who has looked at which canvas, one row per canvas and person (canvas_views, migration 0041).
 *
 *   GET /api/v1/projects/{id}/views?limit=500&offset=0
 *
 * Reviewers and owners only. `nextOffset` is null on the last page.
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'reviewer');
  const params = new URL(req.url).searchParams;
  const int = (name: string, fallback: number) => {
    const v = Math.trunc(Number(params.get(name) ?? fallback));
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  const limit = Math.min(int('limit', 500) || 500, 1000);
  const offset = int('offset', 0);
  const rows = await ctx.repo.listCanvasViews(id, limit + 1, offset);
  return jsonResponse({ views: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
});
