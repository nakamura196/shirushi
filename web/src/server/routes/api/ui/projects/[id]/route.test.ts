/**
 * GET /api/ui/projects/{id}: the project page's data in one request (lib/views/project.ts).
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

const get = (query?: Record<string, string>, id = t.project.id) => callJson(GET, { params: { id }, query });

describe('GET /api/ui/projects/{id} — list', () => {
  it('returns sources, totals and the owner-only parts', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.kind).toBe('list');
    expect(body.project.id).toBe(t.project.id);
    expect(body.viewer).toMatchObject({ role: 'owner', isOwner: true, canEdit: true });
    expect(body.list.rows.map((r: { source: { id: string } }) => r.source.id)).toEqual([t.source.id]);
    expect(body.list.total).toBe(1);
    expect(body.list.pages).toBe(1);
    expect(body.totals).toMatchObject({ canvases: 1, approved: 0, sources: 1, sourcesDone: 0 });
    expect(body.nextCanvasId).toBe(t.canvasId);
    expect(body.mine).toEqual({ confirmed: 0, fixed: 0, added: 0, canvases: 0 });
    expect(body.members).toHaveLength(1);
    expect(body.recent).not.toBeNull();
  });

  it('filters the source list by q and stage (query parameters)', async () => {
    const b = await t.repo.createSource({ projectId: t.project.id, title: '別の史料' });
    await seedCanvas(t.repo, t.project.id, b.id, t.owner.id, 'https://example.invalid/a/1.jpg');
    expect((await get()).body.list.total).toBe(2);
    const byName = await get({ q: '別の' });
    expect(byName.body.list.rows.map((r: { source: { id: string } }) => r.source.id)).toEqual([b.id]);
    expect(byName.body.query.q).toBe('別の');
    const none = await get({ q: 'ないものです' });
    expect(none.body.list.total).toBe(0);
    const bad = await get({ stage: 'nonsense', page: '0' });
    expect(bad.body.query).toMatchObject({ stage: null, page: 1 });
  });

  it('a viewer sees no members, invites or owner-only data', async () => {
    const viewer = await seedUser(t.repo, 'v1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.viewer).toMatchObject({ role: 'viewer', isOwner: false, canEdit: false });
    expect(body.invites).toEqual([]);
    expect(body.facetCandidates).toEqual([]);
    expect(body.canvasLabels).toEqual([]);
    expect(body.projectKeys).toEqual([]);
  });
});

describe('GET /api/ui/projects/{id} — access', () => {
  it('a private project is 404 without login and for outsiders', async () => {
    anonymous();
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
  });

  it('an unknown project is 404', async () => {
    expect((await get(undefined, 'nope')).status).toBe(404);
  });

  it('a public project opens without login: no members, no recent work', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.viewer).toMatchObject({ role: null, canEdit: false, seesMembers: false });
    expect(body.members).toEqual([]);
    expect(body.recent).toBeNull();
    expect(body.mine).toBeNull();
    expect(body.myId).toBeNull();
  });
});

describe('GET /api/ui/projects/{id} — koui', () => {
  beforeEach(async () => {
    await t.repo.updateProject(t.project.id, { workflow: 'koui', visibility: 'public' });
  });

  it('returns the koui entrance, and the list with view=all', async () => {
    const { body } = await get();
    expect(body.kind).toBe('koui');
    expect(body.project).toMatchObject({ id: t.project.id, title: t.project.title });
    expect(body.hasGuidelines).toBe(false);
    expect(body.holds).toEqual([]);
    expect(body.me).toBe(t.owner.id);
    expect((await get({ view: 'all' })).body.kind).toBe('list');

    await t.repo.updateProject(t.project.id, { guidelines: '記号は字の直前に置く' });
    expect((await get()).body.hasGuidelines).toBe(true);
  });

  it('lists unread replies for members (myReplies), null for visitors', async () => {
    const ch = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    const base = { projectId: t.project.id, canvasId: t.canvasId };
    const hold = await t.repo.addComment({ ...base, userId: t.owner.id, body: '迷う', targetKind: 'char', targetId: ch.id, asksHelp: true });
    expect((await get()).body.myReplies).toEqual({ count: 0, threads: [] });

    const helper = await seedUser(t.repo, 'helper', '手伝う人');
    await t.repo.setMemberRole(t.project.id, helper.id, 'editor');
    await new Promise((r) => setTimeout(r, 5));
    await t.repo.addComment({ ...base, userId: helper.id, body: '合っています', parentId: hold.id });

    const { body } = await get();
    expect(body.myReplies.count).toBe(1);
    expect(body.myReplies.threads[0]).toMatchObject({
      holdId: hold.id,
      canvasId: t.canvasId,
      targetId: ch.id,
      body: '迷う',
      lastReplierName: helper.name,
    });
    expect(body.holds).toHaveLength(1);
    expect(body.holds[0]).toMatchObject({ replyCount: 1, unread: true });

    anonymous();
    expect((await get()).body.myReplies).toBeNull();
  });

  it('hides worker names from outsiders (help requests)', async () => {
    const ch = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    await t.repo.addComment({
      projectId: t.project.id,
      canvasId: t.canvasId,
      userId: t.owner.id,
      body: 'この行',
      targetKind: 'char',
      targetId: ch.id,
      asksHelp: true,
    });
    expect((await get()).body.holds[0].userName).toBe(t.owner.name);
    anonymous();
    const { body } = await get();
    expect(body.holds).toHaveLength(1);
    expect(body.holds[0].userName).not.toBe(t.owner.name);
    expect(body.me).toBeNull();
  });
});
