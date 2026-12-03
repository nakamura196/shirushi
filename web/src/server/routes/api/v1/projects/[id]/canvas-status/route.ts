import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';
import { canReviewRole, type CanvasStatus } from '@/storage/types';

/**
 * コマの段階をまとめて動かす。
 *
 *   POST /api/v1/projects/{id}/canvas-status
 *     { to: "needs_review", from?: "untouched", sourceId?: "<id>" }
 *
 * **実運用で最初にやることがこれ。** 機械が付けた数百コマを「専門家に見てほしい」状態に
 * するのに、画面から 1 枚ずつ押させるのは続かない。
 *
 * ## 安全のための制限
 *
 * - **`from` を省くと、`to` 以外のすべてが動く。** 既に承認したコマまで引き戻す事故が
 *   起きるので、`from` を指定して「この段階のものだけ」に絞るのを勧める
 * - **`approved` へはまとめて動かせない。** 承認は「レビュアがそのコマの中身に目を通した」
 *   宣言で、まとめて押せてしまうと意味が消える (docs/COLLABORATION.md §2)。
 *   1 枚ずつ中身を見て押すこと
 * - **承認済みを動かせるのは reviewer 以上。** editor が承認を迂回できないようにする
 */
const STATUSES: CanvasStatus[] = ['untouched', 'in_progress', 'needs_review', 'approved'];

export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'editor');
  const body = await readJson(req);

  const to = body.to;
  if (typeof to !== 'string' || !STATUSES.includes(to as CanvasStatus)) {
    throw new HttpError(400, `to は ${STATUSES.join(' / ')} です`);
  }
  if (to === 'approved') {
    throw new HttpError(
      400,
      '承認はまとめて押せません。承認は「コマの中身に目を通した」という宣言なので、1 枚ずつ確認してください',
    );
  }

  const from = body.from;
  if (from !== undefined && (typeof from !== 'string' || !STATUSES.includes(from as CanvasStatus))) {
    throw new HttpError(400, `from は ${STATUSES.join(' / ')} です`);
  }
  // 承認済みを引き剥がす操作は reviewer 以上に限る (1 枚ずつの差し戻しと同じ規則)。
  if ((from === 'approved' || from === undefined) && !canReviewRole(role)) {
    throw new HttpError(
      403,
      '承認済みを含めて動かせるのはレビュア以上です。from を指定して対象を絞ってください',
    );
  }

  const changed = await ctx.repo.bulkSetCanvasStatus({
    projectId: id,
    sourceId: typeof body.sourceId === 'string' ? body.sourceId : null,
    to: to as CanvasStatus,
    from: (from as CanvasStatus) ?? null,
    userId: ctx.user.id,
  });

  // 1 枚ずつの操作と違い、まとめた 1 件として履歴に残す
  // (393 行の履歴で他の動きが埋もれるのを避ける)。
  await ctx.repo.logActivity(id, ctx.user.id, [
    {
      canvasId: null,
      kind: 'canvas.status',
      refId: null,
      before: { from: from ?? null, sourceId: body.sourceId ?? null },
      after: { to, changed },
    },
  ]);

  return jsonResponse({ changed });
});
