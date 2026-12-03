import { jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';
import { hideUserNames } from '@/lib/worker-names';
import { canSeeMembers } from '@/domain/access';
import { ACTIVITY_KINDS, type ActivityKind } from '@/storage/types';

/**
 * プロジェクト全体の編集履歴と、貢献の集計 (docs/COLLABORATION.md §1・§3)。
 *
 *   GET /api/v1/projects/{id}/activity?limit=50&before=<id>&exclude=canvas.import
 *   GET /api/v1/projects/{id}/activity?summary=1&since=2026-07-01
 *
 * `summary=1` が貢献集計 (ランキングの材料)。集計は idx_activity_user
 * (0002_review_workflow.sql) が無いと全走査になる。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'viewer');
  const canSee = canSeeMembers(role, ctx.user?.isAdmin);

  const params = new URL(req.url).searchParams;

  if (params.get('summary') === '1') {
    const since = params.get('since');
    return jsonResponse({ contributions: hideUserNames(await ctx.repo.contributions(id, since), canSee) });
  }

  const limit = Math.min(Number(params.get('limit') ?? 50) || 50, 200);
  const beforeRaw = params.get('before');
  const before = beforeRaw ? Number(beforeRaw) : null;

  // exclude=canvas.import,... 知らない種類は黙って捨てる (SQL に渡すのは既知の値だけ)。
  const exclude = (params.get('exclude') ?? '')
    .split(',')
    .filter((k): k is ActivityKind => (ACTIVITY_KINDS as readonly string[]).includes(k));

  const page = await ctx.repo.listActivityPage(
    id,
    null,
    limit,
    Number.isFinite(before) ? before : null,
    null,
    exclude,
  );
  return jsonResponse({ ...page, entries: hideUserNames(page.entries, canSee) });
});
