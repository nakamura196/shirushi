import { normalizeThreshold } from '@/domain/confidence';
import { jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * 自信度の低い注記 (docs/CONFIDENCE.md)。**見る順番のための口**で、判定の口ではない。
 *
 *   GET /api/v1/projects/{id}/low-confidence?canvas=<canvas id>
 *   GET /api/v1/projects/{id}/low-confidence?source=<source id>&max_score=0.3&limit=100
 *
 * 低い順 (min(det, rec) の昇順) に返す。用途は「このコマの中で怪しい文字だけ順に見る」。
 *
 * **人が結論を出した注記 (fixed / rejected) は返さない。** 却下しても det_score は
 * 低いままなので、混ぜると片付けたはずの誤検出が永久に先頭へ居座る。
 *
 * `max_score` は「低い」とみなす目盛り (0–1、既定 0.5) で、**決定境界ではない**。
 * 中世文書の花押 419 件では 0.9 以上でも 8.1% が誤検出、0.3–0.5 帯は 54.8% と
 * ほぼコイントスで、どこで切っても「切った側が正しい」とは言えない。
 * ここで返すのは「先に見た方がよい順」であって「間違っているもの」ではない。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Number(params.get('limit') ?? 200) || 200, 500);
  const maxScore = normalizeThreshold(params.get('max_score'));

  const hits = await ctx.repo.listLowConfidence(id, {
    limit,
    maxScore,
    canvasId: params.get('canvas'),
    sourceId: params.get('source'),
  });
  // 使った目盛りを一緒に返す。閾値が応答に無いと、受け取った側が
  // 「これは低信頼と判定されたもの」と読み替えてしまう。
  return jsonResponse({ maxScore, ...hits });
});
