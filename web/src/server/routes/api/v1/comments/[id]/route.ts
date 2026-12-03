import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';
import { canReviewRole } from '@/storage/types';

/**
 * コメント 1 件の操作。
 *
 *   PATCH  /api/v1/comments/{id}   { resolved: true | false, resolution?: string }  (resolution: one line, only with resolved: true)
 *   DELETE /api/v1/comments/{id}
 *
 * **解決は削除ではない。** やり取りは後から読む文脈になるので、閉じるだけで残す。
 * 消せるのは書いた本人と owner だけ (他人の発言を消せると議論が成立しない)。
 * 解決の開け閉めは本人に加えてレビュア以上もできる — 添削希望に答えた人が閉じられないと、
 * 行列が片付かない。
 */
async function load(ctx: Parameters<Parameters<typeof withAuth>[0]>[1], id: string) {
  const comment = await ctx.repo.findComment(id);
  if (!comment) throw new HttpError(404, 'コメントが見つかりません');
  const { role } = await requireProjectRole(ctx, comment.projectId, 'viewer');
  return { comment, role };
}

export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { comment, role } = await load(ctx, id);
  if (comment.userId !== ctx.user.id && !canReviewRole(role)) {
    throw new HttpError(403, '開け閉めできるのは本人とレビュア以上です');
  }

  const body = await readJson(req);
  if (typeof body.resolved !== 'boolean') {
    throw new HttpError(400, 'resolved は真偽値で指定してください');
  }
  if (comment.parentId) throw new HttpError(400, '返信は解決できません。元の保留を解いてください');
  let resolution: string | null = null;
  if (body.resolution !== undefined && body.resolution !== null) {
    if (typeof body.resolution !== 'string') throw new HttpError(400, 'resolution は文字列で指定してください');
    resolution = body.resolution.trim();
    if (resolution.length > 500) throw new HttpError(400, 'resolution が長すぎます (500 文字まで)');
  }
  return jsonResponse({
    comment: await ctx.repo.setCommentResolved(
      id,
      body.resolved,
      ctx.user.id,
      body.resolved ? resolution : null,
    ),
  });
});

export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { comment, role } = await load(ctx, id);
  if (comment.userId !== ctx.user.id && role !== 'owner') {
    throw new HttpError(403, '消せるのは本人と owner だけです');
  }
  // A hold other people have answered is a record of their words; only the owner may remove it.
  if (!comment.parentId && role !== 'owner' && (await ctx.repo.countRepliesFromOthers(id, comment.userId)) > 0) {
    throw new HttpError(409, '他の人の返信が付いているので、消せるのは owner だけです');
  }
  return jsonResponse({ comment: await ctx.repo.deleteComment(id) });
});
