import { normalizeThreshold } from '@/domain/confidence';
import { HttpError, jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';
import type { ReviewQueueOrder } from '@/storage/types';

/**
 * 承認待ちのコマ (docs/COLLABORATION.md §2)。レビュアの作業待ち行列。
 *
 *   GET /api/v1/projects/{id}/review-queue?limit=50
 *   GET /api/v1/projects/{id}/review-queue?order=confidence&threshold=0.5
 *
 * 既定は古い申告から順。**待たせている順**であって、直近の更新順ではない。
 * 申告が滞留しているコマから片付けられるようにするため。
 *
 * `order=confidence` にすると「怪しい順」— 閾値以下の未確認注記が多いコマから返す
 * (docs/CONFIDENCE.md)。**自信度で承認や却下を決めることはしない。** 0.9 以上でも
 * 8.1% は誤検出で、草名・影字のような系統的な誤りは高信頼度のまま誤るため、
 * 閾値で切り分ける根拠が無い。使えるのは単調性 = **見る順番**だけ。
 * `threshold` は「低い」とみなす目盛りで、判定の境界ではない (0–1、既定 0.5)。
 *
 * 読めるのは viewer 以上。承認できるのは reviewer 以上だが、**何が待っているかは
 * 全員に見える方がよい** — 申告した本人が「自分の依頼がまだ処理されていない」ことを
 * 確かめられないと、同じコマを二重に申告することになる。
 */
const ORDERS: readonly string[] = ['updated_at', 'confidence'];

export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Number(params.get('limit') ?? 50) || 50, 200);

  const order = params.get('order');
  if (order && !ORDERS.includes(order)) {
    throw new HttpError(400, `order は ${ORDERS.join(' / ')} のいずれかです`);
  }
  const threshold = normalizeThreshold(params.get('threshold'));

  const canvases = await ctx.repo.listReviewQueue(id, {
    limit,
    order: (order as ReviewQueueOrder | null) ?? null,
    threshold,
  });
  // 使った閾値も返す。返ってきた lowConfidence が「何を数えた値か」が
  // 応答だけで分かるようにするため。
  return jsonResponse({ order: order ?? 'updated_at', threshold, canvases });
});
