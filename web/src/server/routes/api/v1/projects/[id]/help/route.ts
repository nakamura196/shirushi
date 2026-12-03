import { jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';
import { hideUserNames } from '@/lib/worker-names';
import { canSeeMembers } from '@/domain/access';

/**
 * 未解決の添削希望 (docs/COLLABORATION.md §5-5)。
 *
 *   GET /api/v1/projects/{id}/help?limit=50
 *
 * `needs_review` はコマ単位の申告だが、こちらは**もっと細かい粒度**の
 * 「ここを見てほしい」。1 文字だけ分からない時に、コマ全体を確認待ちにする必要はない。
 *
 * 古い順 = 待たせている順。レビューの行列と同じ並べ方にしてある。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'viewer');

  const limit = Math.min(Number(new URL(req.url).searchParams.get('limit') ?? 50) || 50, 200);
  const requests = await ctx.repo.listHelpRequests(id, limit);
  return jsonResponse({ requests: hideUserNames(requests, canSeeMembers(role, ctx.user?.isAdmin)) });
});
