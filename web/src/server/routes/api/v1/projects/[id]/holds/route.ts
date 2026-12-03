import { HttpError, jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';
import { listVisibleHolds } from '@/lib/views/holds';
import type { HoldStatus } from '@/storage/types';

/**
 * Past holds with their replies and how they were settled (the 「これまでの保留」 page).
 *
 *   GET /api/v1/projects/{id}/holds?status=all|open|resolved&limit=200
 *
 * Unlike /help (open holds only, oldest first), this lists resolved ones too, ordered by
 * source, page and row. Public projects show it to logged-in outsiders with worker names hidden.
 */
const STATUSES: HoldStatus[] = ['all', 'open', 'resolved'];

export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');

  const q = new URL(req.url).searchParams;
  const status = (q.get('status') ?? 'all') as HoldStatus;
  if (!STATUSES.includes(status)) throw new HttpError(400, 'status は all / open / resolved のどれかです');
  const limit = Math.min(Number(q.get('limit') ?? 200) || 200, 1000);

  const holds = await listVisibleHolds({ repo: ctx.repo, user: ctx.user, project, role }, { status, limit });
  return jsonResponse({ holds });
});
