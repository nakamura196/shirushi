import { jsonResponse, requireCanvasRole, withAuth } from '@/lib/api-route';

/**
 * このコマの控え一覧 (docs/COLLABORATION.md §1.2)。
 *
 * 控えは再推論・一括投入の直前に自動で取られる。取れなかった場合
 * (注記が多すぎる / 元が空) は行が作られないので、**一覧が空 = 戻せない**。
 *
 *   GET /api/v1/canvases/{id}/snapshots?limit=10
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireCanvasRole(ctx, id, 'viewer');
  const limit = Math.min(Number(new URL(req.url).searchParams.get('limit') ?? 10) || 10, 50);
  return jsonResponse({ snapshots: await ctx.repo.listSnapshots(id, limit) });
});
