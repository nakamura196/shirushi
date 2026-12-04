import { canSeeMembers } from '@/domain/access';
import { HttpError, jsonResponse, readJson, requireProjectRole, requireString, withAuth } from '@/lib/api-route';
import type { Role } from '@/storage/types';

const ROLES: Role[] = ['owner', 'reviewer', 'editor', 'viewer'];

function asRole(v: unknown): Role {
  if (typeof v !== 'string' || !ROLES.includes(v as Role)) {
    throw new HttpError(400, `role は ${ROLES.join(' / ')} です`);
  }
  return v as Role;
}

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { role } = await requireProjectRole(ctx, id, 'viewer');
  const [members, invites] = await Promise.all([
    canSeeMembers(role, ctx.user?.isAdmin) ? ctx.repo.listMembers(id) : Promise.resolve([]),
    role === 'owner' ? ctx.repo.listInvites(id) : Promise.resolve([]),
  ]);
  return jsonResponse({ members, invites });
});

/**
 * メールアドレスで招待する / 既存メンバーの権限を変える。
 *
 * 相手がまだログインしたことがなくても招待できる。相手が次にログインした時点で
 * コールバックが claimInvites を呼び、メンバーに変わる。
 * Firestore 版では「招待された本人はまだプロジェクトを読めない」ために
 * blind write の整合性をルールで検証していたが、サーバがあるなら不要。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project } = await requireProjectRole(ctx, id, 'owner');
  const body = await readJson(req);
  const role = asRole(body.role);

  if (typeof body.userId === 'string' && body.userId) {
    if (body.userId === project.ownerId && role !== 'owner') {
      throw new HttpError(400, 'オーナーの権限は下げられません。先に他の人へ移譲してください');
    }
    await ctx.repo.setMemberRole(id, body.userId, role);
    return jsonResponse({ members: await ctx.repo.listMembers(id) });
  }

  const email = requireString(body, 'email');
  if (!email.includes('@')) throw new HttpError(400, 'email の形式が不正です');
  await ctx.repo.invite(id, email, role, ctx.user.id);
  return jsonResponse({ invites: await ctx.repo.listInvites(id) }, 201);
});

/**
 * メンバーを外す / 招待を取り消す。
 *
 * Any member may remove themselves (leave). Owners invite and add people without the other
 * person's consent, so leaving must not depend on the owner.
 */
export const DELETE = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const params = new URL(req.url).searchParams;
  const userId = params.get('userId');

  if (userId && userId === ctx.user.id) {
    const { project } = await requireProjectRole(ctx, id, 'viewer');
    if (userId === project.ownerId) {
      throw new HttpError(400, 'オーナーは抜けられません。先に権限を移譲してください');
    }
    await ctx.repo.removeMember(id, userId);
    return jsonResponse({ members: [] });
  }

  const { project } = await requireProjectRole(ctx, id, 'owner');
  if (userId) {
    if (userId === project.ownerId) {
      throw new HttpError(400, 'オーナーは外せません。先に権限を移譲してください');
    }
    await ctx.repo.removeMember(id, userId);
    return jsonResponse({ members: await ctx.repo.listMembers(id) });
  }

  const email = params.get('email');
  if (!email) throw new HttpError(400, 'userId か email が必要です');
  await ctx.repo.revokeInvite(id, email);
  return jsonResponse({ invites: await ctx.repo.listInvites(id) });
});
