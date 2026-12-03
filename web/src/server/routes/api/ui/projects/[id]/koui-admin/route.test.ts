/**
 * GET /api/ui/projects/{id}/koui-admin: the koui admin page's data (lib/views/koui-admin.ts). Owner only.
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

const get = (id = t.project.id) => callJson(GET, { params: { id } });

describe('GET /api/ui/projects/{id}/koui-admin', () => {
  it('is 404 for a project that is not a koui project', async () => {
    expect((await get()).status).toBe(404);
  });

  it('returns the empty shape for a fresh koui project', async () => {
    await t.repo.updateProject(t.project.id, { workflow: 'koui' });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.project).toEqual({ id: t.project.id, title: t.project.title });
    expect(body.people).toEqual([]);
    expect(body.fixes).toEqual([]);
    expect(body.fixesTotal).toBe(0);
    expect(body.deleted).toBe(0);
    expect(body.unknown).toBe(0);
  });

  it('is owner only: members, outsiders and anonymous get 404', async () => {
    await t.repo.updateProject(t.project.id, { workflow: 'koui', visibility: 'public' });
    const editor = await seedUser(t.repo, 'e1', '編集者');
    await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
    t.as(editor);
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
    anonymous();
    expect((await get()).status).toBe(404);
  });
});
