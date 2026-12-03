import { HttpError, jsonResponse, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * POST /api/v1/comments/{id}/read
 *
 * Marks a hold's thread as read for the caller (up to now). Only roots have threads.
 * Anyone who can view the project may call it; it only touches their own read position.
 */
export const POST = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const comment = await ctx.repo.findComment(id);
  if (!comment) throw new HttpError(404, 'コメントが見つかりません');
  await requireProjectRole(ctx, comment.projectId, 'viewer');
  if (comment.parentId) throw new HttpError(400, '既読にできるのは元の保留だけです');
  await ctx.repo.markCommentRead(ctx.user.id, id);
  return jsonResponse({ ok: true });
});
