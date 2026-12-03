/**
 * GET /api/ui/projects/{id}/export: the export page's data (lib/views/export.ts).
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

describe('GET /api/ui/projects/{id}/export', () => {
  it('returns the project with its export settings', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.project.id).toBe(t.project.id);
    expect(body.project).toHaveProperty('fields');
    expect(body.viewer).toMatchObject({ role: 'owner' });
  });
});

describe('GET /api/ui/projects/{id}/export — access', () => {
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
