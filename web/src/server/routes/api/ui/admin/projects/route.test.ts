/**
 * GET /api/ui/admin/projects: the site-admin overview's project rows (lib/views/admin-overview.ts). Admins only.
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
import { makeChars, seedCanvas, seedUser, canvasUrl } from '@/storage/testing/harness';
import { GET } from './route';

let t: RouteTest;
beforeEach(async () => {
  t = await createRouteTest();
});

const get = () => callJson(GET);
const makeAdmin = async (sub: string) => {
  const u = await seedUser(t.repo, sub, '管理者');
  await t.db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(u.id).run();
  return (await t.repo.findUser(u.id))!;
};

describe('GET /api/ui/admin/projects', () => {
  it('is 404 for non-admins and anonymous, even for a project owner', async () => {
    t.as(t.owner);
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'plain', '一般'));
    expect((await get()).status).toBe(404);
    anonymous();
    expect((await get()).status).toBe(404);
  });

  it('returns counts per project, hides nothing server-side, and marks personal projects', async () => {
    const c2 = await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, canvasUrl('a', 1));
    await t.repo.setCanvasStatus(c2, 'approved', t.owner.id);
    await t.repo.replaceMachineChars(t.canvasId, makeChars(3), { detector: 'x', recognizer: null, method: 'test' }, t.owner.id);
    const personal = await t.repo.getOrCreatePersonalProject(t.owner.id, 'mine');

    t.as(await makeAdmin('adm'));
    const { status, body } = await get();
    expect(status).toBe(200);
    const row = body.projects.find((p: any) => p.id === t.project.id);
    expect(row).toMatchObject({
      title: t.project.title,
      ownerName: '所有者',
      personal: false,
      nCanvases: 2,
      nChars: 3,
      nKaos: 0,
      nMarks: 0,
      nNotes: 0,
    });
    expect(row.status).toEqual({ untouched: 1, in_progress: 0, needs_review: 0, approved: 1 });
    expect(row.estimatedBytes).toBeGreaterThanOrEqual(2 * 1040 + 3 * 670);
    expect(body.projects.find((p: any) => p.id === personal.id).personal).toBe(true);
    expect(body.estimatedBytes).toBe(body.projects.reduce((a: number, p: any) => a + p.estimatedBytes, 0));
    expect(body.totalBytes === null || body.totalBytes > 0).toBe(true);
  });
});
