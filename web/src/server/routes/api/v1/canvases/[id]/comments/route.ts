import {
  HttpError,
  jsonResponse,
  readJson,
  requireCanvasRole,
  requireString,
  withAuth,
} from '@/lib/api-route';
import { canSeeMembers } from '@/domain/access';
import { hideUserNames } from '@/lib/worker-names';
import type { CommentTarget } from '@/storage/types';

/**
 * コマのコメント (docs/COLLABORATION.md §5-5)。
 *
 *   GET  /api/v1/canvases/{id}/comments
 *   POST /api/v1/canvases/{id}/comments  { body, targetKind?, targetId?, asksHelp?, parentId? }
 *
 * `parentId` makes the comment a reply to a hold (a root comment on the same canvas).
 * A reply takes the hold's target and is never a hold itself.
 *
 * みんなで翻刻の「編集コメント」「添削希望」に相当。あちらはコマ 1 枚の翻刻テキストが
 * 単位だが、こちらは `targetKind` / `targetId` で**注記を名指しできる**。
 * 「この字が読めない」を字そのものに刺せる。
 *
 * **書けるのは実際のメンバーだけ。** 公開プロジェクトは未ログインでも読めるが、
 * 読めることと書けることは別。`role` が null (= 公開だから見えているだけ) を弾く。
 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireCanvasRole(ctx, id, 'viewer');
  const comments = await ctx.repo.listComments(id);
  // 本文は公開だが、書いた人の名前はメンバー外に見せない
  return jsonResponse({ comments: hideUserNames(comments, canSeeMembers(role, ctx.user?.isAdmin)) });
});

export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'viewer');
  if (!role) throw new HttpError(403, 'コメントを書けるのはメンバーだけです');

  const body = await readJson(req);
  const text = requireString(body, 'body').trim();
  if (!text) throw new HttpError(400, 'body は必須です');
  if (text.length > 4000) throw new HttpError(400, 'body が長すぎます (4000 文字まで)');

  if (body.parentId !== undefined && body.parentId !== null) {
    if (typeof body.parentId !== 'string') throw new HttpError(400, 'parentId は文字列で指定してください');
    const parent = await ctx.repo.findComment(body.parentId);
    if (!parent || parent.canvasId !== id) {
      throw new HttpError(400, '返信先がこのコマに見つかりません');
    }
    if (parent.parentId) throw new HttpError(400, '返信への返信はできません。元の保留に返信してください');
    const reply = await ctx.repo.addComment({
      projectId: canvas.projectId,
      canvasId: id,
      userId: ctx.user.id,
      body: text,
      targetKind: parent.targetKind,
      targetId: parent.targetId,
      asksHelp: false,
      parentId: parent.id,
    });
    return jsonResponse({ comment: reply }, 201);
  }

  const targetKind = body.targetKind as CommentTarget | undefined;
  if (targetKind && targetKind !== 'char' && targetKind !== 'kao') {
    throw new HttpError(400, 'targetKind は char / kao のいずれかです');
  }
  // 名指しするなら id も要る。片方だけだと「何を指しているか」が消える
  const targetId = typeof body.targetId === 'string' ? body.targetId : null;
  if (Boolean(targetKind) !== Boolean(targetId)) {
    throw new HttpError(400, 'targetKind と targetId は両方指定してください');
  }

  const comment = await ctx.repo.addComment({
    projectId: canvas.projectId,
    canvasId: id,
    userId: ctx.user.id,
    body: text,
    targetKind: targetKind ?? null,
    targetId,
    asksHelp: body.asksHelp === true,
  });
  return jsonResponse({ comment }, 201);
});
