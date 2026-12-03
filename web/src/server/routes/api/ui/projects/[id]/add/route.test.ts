/**
 * GET /api/ui/projects/{id}/add: the add-canvases page's data, editor or above (lib/views/add.ts).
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

const get = (id = t.project.id, query?: Record<string, string>) => callJson(GET, { params: { id }, query });

describe('GET /api/ui/projects/{id}/add', () => {
  it('returns the project and whether the image proxy is set', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.project.id).toBe(t.project.id);
    expect(typeof body.hasProxy).toBe('boolean');
    expect(body.viewer).toMatchObject({ role: 'owner', canEdit: true });
  });

  it('an editor may open it', async () => {
    const editor = await seedUser(t.repo, 'ed1', '編集者');
    await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
    t.as(editor);
    expect((await get()).status).toBe(200);
  });
});

describe('GET /api/ui/projects/{id}/add — access', () => {
  it('a private project is 404 without login and for outsiders', async () => {
    anonymous();
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
  });

  it('an unknown id is 404', async () => {
    expect((await get('nope')).status).toBe(404);
  });

  it('a viewer of a public project is refused, and so is an anonymous visitor', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    expect([403, 404]).toContain((await get()).status);
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect([403, 404]).toContain((await get()).status);
  });
});
