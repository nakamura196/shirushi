import { jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * 史料の並びを題名の順に直す。持ち主だけ。
 *   POST → { moved: number }   (動かした史料の数。もう題名順なら 0)
 *
 * 史料は取り込んだ順に並ぶので、試しに 1 つだけ先に入れると、それが先頭に来てしまう
 * (校異の確認で「11 花ちるさと」が先頭に来た)。並びは「続きから始める」の行き先にも効く。
 */
export const POST = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  return jsonResponse({ moved: await ctx.repo.sortSourcesByTitle(id) });
});
