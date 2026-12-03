/**
 * GET /api/ui/projects/{id}/search: what the search page loads (lib/views/search.ts).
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

describe('GET /api/ui/projects/{id}/search', () => {
  it('returns the sources and the default filter', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.sources).toEqual([{ id: t.source.id, title: t.source.title }]);
    expect(body.initial).toEqual({ q: '', kind: 'char', provenance: '', source: '', approved: false });
    expect(body.viewer).toMatchObject({ role: 'owner' });
  });

  it('reads the starting filter from the query string', async () => {
    const { body } = await get(t.project.id, { text: '花', kind: 'kao', provenance: 'fixed', source: 's1', approved: '1' });
    expect(body.initial).toEqual({ q: '花', kind: 'kao', provenance: 'fixed', source: 's1', approved: true });
    const q = await get(t.project.id, { q: '月', text: '花' });
    expect(q.body.initial.q).toBe('月');
  });
});

describe('GET /api/ui/projects/{id}/search — access', () => {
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
