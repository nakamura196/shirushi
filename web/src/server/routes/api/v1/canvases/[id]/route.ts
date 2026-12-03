import {
  HttpError,
  jsonResponse,
  optionalString,
  readJson,
  requireCanvasRole,
  withAuth,
} from '@/lib/api-route';
import { checkTransition, touchesReviewStamp, transitionKind } from '@/domain/review';
import { canReviewRole, type CanvasStatus } from '@/storage/types';

/** コマ 1 件と、その注記一式。エディタが最初に読む。 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'viewer');
  const [chars, kaos] = await Promise.all([ctx.repo.listChars(id), ctx.repo.listKaos(id)]);
  return jsonResponse({ canvas, chars, kaos, role });
});

const STATUSES: CanvasStatus[] = ['untouched', 'in_progress', 'needs_review', 'approved'];

/**
 * 校訂段階を動かす (docs/COLLABORATION.md §2)。
 *
 * **`approved` だけは reviewer 以上でないと立てられない。** ここが Scripto から
 * 持ち込んだ要点で、editor ができるのは `needs_review` (「見てください」の申告) まで。
 * 自分で立てた旗と他人が確認した旗を区別できないと、書き出しの選別基準に使えない。
 *
 * 承認済みからの引き剥がし (差し戻し) も reviewer 以上に限る。そうでないと、
 * 承認を回避したい人が自分で in_progress に戻して作業を続けられてしまう。
 */
export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  const status = body.status;
  if (typeof status !== 'string' || !STATUSES.includes(status as CanvasStatus)) {
    throw new HttpError(400, `status は ${STATUSES.join(' / ')} です`);
  }
  const next = status as CanvasStatus;

  // 規則そのものは domain/review.ts にある (review.test.ts が全組み合わせを見ている)。
  const denied = checkTransition(canvas.status, next, role);
  if (denied === 'approve_needs_reviewer') {
    throw new HttpError(403, '承認できるのはレビュア以上です。「確認を依頼」を使ってください');
  }
  if (denied === 'unapprove_needs_reviewer') {
    throw new HttpError(403, '承認済みのコマを差し戻せるのはレビュア以上です');
  }

  const reason = optionalString(body, 'reason') ?? '';

  if (touchesReviewStamp(canvas.status, next)) {
    // 承認印の付け外しを伴う遷移。reviewed_by を status と一緒に動かす。
    await ctx.repo.setCanvasReview(id, next, ctx.user.id, ctx.user.id);
  } else {
    await ctx.repo.setCanvasStatus(id, next, ctx.user.id);
  }

  const kind = transitionKind(canvas.status, next, canReviewRole(role));

  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: id,
      kind,
      before: { status: canvas.status },
      after: reason ? { status: next, reason } : { status: next },
    },
  ]);

  return jsonResponse({ canvas: await ctx.repo.findCanvas(id) });
});

export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'editor');
  // 控えも一緒に消えて元に戻せないので、差し戻しや復元と同じくレビュア以上に限る。
  if (canvas.status === 'approved' && !canReviewRole(role)) {
    throw new HttpError(403, '承認済みのコマを削除できるのはレビュア以上です');
  }
  await ctx.repo.deleteCanvas(id);
  return jsonResponse({ ok: true });
});
