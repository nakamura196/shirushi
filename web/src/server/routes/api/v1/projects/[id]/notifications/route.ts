import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * 通知 (docs/COLLABORATION.md §5-5)。
 *
 *   GET  /api/v1/projects/{id}/notifications?limit=30
 *   POST /api/v1/projects/{id}/notifications  { at? }   ← 既読位置を進める
 *
 * 中身は `activity` と `comments` から導く。**行としては持たない** ので、
 * 「後から通知の種類を増やしても過去のぶんが出る」代わりに、
 * 「読んだかどうか」だけを `notification_reads` に持つ。
 *
 * 対象は**自分が関わったコマ**への他の人の動き。関わっていないコマまで流すと、
 * 通知が「プロジェクトの全履歴」と同じになって誰も読まなくなる。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'viewer');
  // 公開プロジェクトを覗いているだけの人に「あなた宛」は無い
  if (!role) return jsonResponse({ notifications: [], unread: 0 });

  const limit = Math.min(Number(new URL(req.url).searchParams.get('limit') ?? 30) || 30, 100);
  const [notifications, unread] = await Promise.all([
    ctx.repo.listNotifications(id, ctx.user.id, limit),
    ctx.repo.countUnreadNotifications(id, ctx.user.id),
  ]);
  return jsonResponse({ notifications, unread });
});

export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'viewer');
  if (!role) throw new HttpError(403, 'メンバーではありません');

  const body = await readJson(req);
  const at = typeof body.at === 'string' ? body.at : undefined;
  await ctx.repo.markNotificationsRead(id, ctx.user.id, at);
  return jsonResponse({ ok: true });
});
