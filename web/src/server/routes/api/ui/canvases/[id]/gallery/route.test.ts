/**
 * GET /api/ui/canvases/{id}/gallery: the crop gallery's data (lib/views/gallery.ts).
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

const get = (id = t.canvasId) => callJson(GET, { params: { id } });

describe('GET /api/ui/canvases/{id}/gallery', () => {
  it('returns the canvas and its annotations', async () => {
    await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.canvas.id).toBe(t.canvasId);
    expect(body.project.id).toBe(t.project.id);
    expect(body.chars).toHaveLength(1);
    expect(body.kaos).toEqual([]);
    expect(body.viewer).toMatchObject({ role: 'owner' });
  });
});

describe('GET /api/ui/canvases/{id}/gallery — access', () => {
  it('a private project is 404 without login and for outsiders', async () => {
    anonymous();
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
  });

  it('an unknown id is 404', async () => {
    expect((await get('nope')).status).toBe(404);
  });

  it('a public project opens without login, read-only', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.viewer).toMatchObject({ role: null, canEdit: false, seesMembers: false });
  });
});
