/**
 * GET /api/ui/projects/{id}/sources/{sourceId}: the source page's data in one request (lib/views/source.ts).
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
import { seedCanvas, seedUser } from '@/storage/testing/harness';
import { GET } from './route';

let t: RouteTest;
beforeEach(async () => {
  t = await createRouteTest();
});

const get = (query?: Record<string, string>, sourceId = t.source.id, id = t.project.id) =>
  callJson(GET, { params: { id, sourceId }, query });

describe('GET /api/ui/projects/{id}/sources/{sourceId}', () => {
  it('returns the canvases, neighbours and metadata', async () => {
    const b = await t.repo.createSource({ projectId: t.project.id, title: '史料 B' });
    await seedCanvas(t.repo, t.project.id, b.id, t.owner.id, 'https://example.invalid/a/1.jpg');
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.kind).toBe('canvases');
    expect(body.source.id).toBe(t.source.id);
    expect(body.canvases.map((c: { id: string }) => c.id)).toEqual([t.canvasId]);
    expect(body.total).toBe(1);
    expect(body.page).toBe(1);
    expect(body.pages).toBe(1);
    expect(body.nextCanvasId).toBe(t.canvasId);
    expect(body.prev).toBeNull();
    expect(body.next).toEqual({ id: b.id, title: '史料 B' });
    expect(body.viewer).toMatchObject({ role: 'owner', canEdit: true });
  });

  it('page is a query parameter (out-of-range page gives no canvases, bad page is 1)', async () => {
    const r2 = await get({ page: '2' });
    expect(r2.body.page).toBe(2);
    expect(r2.body.canvases).toEqual([]);
    expect((await get({ page: 'x' })).body.page).toBe(1);
  });

  it('a source that is not in the project is 404', async () => {
    expect((await get(undefined, 'nope')).status).toBe(404);
    const other = await seedUser(t.repo, 'o2', '別の人');
    const p2 = await t.repo.createProject(other.id, '別', '');
    expect((await get(undefined, t.source.id, p2.id)).status).toBe(404);
  });

  it('a private project is 404 without login and for outsiders; a public one opens', async () => {
    anonymous();
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.viewer).toMatchObject({ role: null, canEdit: false });
  });

  it('koui projects get the sheet list, hiding claim names from outsiders; view=all gives canvases', async () => {
    await t.repo.updateProject(t.project.id, { workflow: 'koui', visibility: 'public' });
    const owner = await get();
    expect(owner.body.kind).toBe('koui');
    expect(owner.body.pages).toBeInstanceOf(Array);
    expect(owner.body.me).toBe(t.owner.id);
    anonymous();
    const anon = await get();
    expect(anon.status).toBe(200);
    expect(anon.body.me).toBeNull();
    expect((await get({ view: 'all' })).body.kind).toBe('canvases');
  });
});
