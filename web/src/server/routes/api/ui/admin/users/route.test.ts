/**
 * GET /api/ui/admin/users: the site-admin overview's user rows (lib/views/admin-overview.ts). Admins only.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/storage', () => ({
  getRepository: async () => (await import('@/lib/testing/route-harness')).routeState.repo,
}));
vi.mock('@/auth/session', () => ({
  readSession: async () => ({
    userId: (await import('@/lib/testing/route-harness')).routeState.userId,
    sessionVersion: 0,
  }),
}));

import { anonymous, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedUser } from '@/storage/testing/harness';
import { GET } from './route';

let t: RouteTest;
beforeEach(async () => {
  t = await createRouteTest();
});

const get = () => callJson(GET);

describe('GET /api/ui/admin/users', () => {
  it('is 404 for non-admins and anonymous', async () => {
    t.as(t.owner);
    expect((await get()).status).toBe(404);
    anonymous();
    expect((await get()).status).toBe(404);
  });

  it('counts owned projects and memberships without personal projects, plus recent human activity', async () => {
    const editor = await seedUser(t.repo, 'e1', '編集者');
    await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
    await t.repo.getOrCreatePersonalProject(editor.id, 'mine');
    const adm = await seedUser(t.repo, 'adm', '管理者');
    await t.db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(adm.id).run();
    const at = new Date().toISOString();
    const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const ins = (kind: string, when: string) =>
      t.db
        .prepare('INSERT INTO activity (project_id, user_id, kind, at) VALUES (?, ?, ?, ?)')
        .bind(t.project.id, editor.id, kind, when)
        .run();
    await ins('char.edit', at);
    await ins('char.edit', old);
    await ins('canvas.import', at); // not human work

    t.as(adm);
    const { status, body } = await get();
    expect(status).toBe(200);
    const byId = (id: string) => body.users.find((u: any) => u.id === id);
    expect(byId(t.owner.id)).toMatchObject({ nOwned: 1, memberships: { owner: 1 }, hasPersonalProject: false });
    expect(byId(editor.id)).toMatchObject({
      nOwned: 0,
      memberships: { editor: 1 },
      hasPersonalProject: true,
      lastActivityAt: at,
      recentActivity: 1,
    });
    expect(byId(adm.id).lastActivityAt).toBeNull();
    expect(body.days).toBe(30);
  });
});
