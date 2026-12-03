/**
 * GET /api/ui/canvases/{id}: the canvas page's data in one request (lib/views/canvas.ts).
 * Access as the page has it, and worker names hidden from outsiders.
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

describe('GET /api/ui/canvases/{id} — editor', () => {
  it('returns the canvas, its annotations and the viewer flags', async () => {
    await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.kind).toBe('editor');
    expect(body.canvas.id).toBe(t.canvasId);
    expect(body.project.id).toBe(t.project.id);
    expect(body.chars).toHaveLength(1);
    expect(body.kaos).toEqual([]);
    expect(body.viewer).toMatchObject({ role: 'owner', canEdit: true, canReview: true, isOwner: true });
    expect(body.nextToCheck).toBeNull();
    expect(body.missingCanvasFields).toEqual([]);
  });

  it('lists required canvas fields that are empty', async () => {
    await t.repo.updateProject(t.project.id, {
      fields: {
        source: [],
        canvas: [{ label: '年代', name: null, type: 'text', options: [], default: null, required: true, hint: null }],
        char: [],
        region: [],
        note: [],
      },
    });
    const { body } = await get();
    expect(body.missingCanvasFields.map((d: { label: string }) => d.label)).toEqual(['年代']);
  });

  it('a viewer gets read-only flags', async () => {
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.viewer).toMatchObject({ role: 'viewer', canEdit: false, isOwner: false, seesMembers: true });
  });
});

describe('GET /api/ui/canvases/{id} — access', () => {
  it('a private project is 404 without login and for outsiders', async () => {
    anonymous();
    expect((await get()).status).toBe(404);
    t.as(await seedUser(t.repo, 'out1', '部外者'));
    expect((await get()).status).toBe(404);
  });

  it('an unknown canvas is 404', async () => {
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

describe('GET /api/ui/canvases/{id} — koui', () => {
  beforeEach(async () => {
    await t.repo.updateProject(t.project.id, { workflow: 'koui', visibility: 'public' });
  });

  it('returns the koui shape with holds on rows only (resolved ones carry resolvedAt)', async () => {
    const ch = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    const base = { projectId: t.project.id, canvasId: t.canvasId, userId: t.owner.id };
    await t.repo.addComment({ ...base, body: 'この行', targetKind: 'char', targetId: ch.id, asksHelp: true });
    await t.repo.addComment({ ...base, body: 'ただのコメント', targetKind: 'char', targetId: ch.id });
    await t.repo.addComment({ ...base, body: 'コマ全体', asksHelp: true });
    const solved = await t.repo.addComment({ ...base, body: '解決', targetKind: 'char', targetId: ch.id, asksHelp: true });
    await t.repo.setCommentResolved(solved.id, true, t.owner.id);

    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.kind).toBe('koui');
    expect(body.project).toEqual({ id: t.project.id, title: t.project.title });
    expect(body.hasGuidelines).toBe(false);
    expect(body.sourceTitle).toBe(t.source.title);
    expect(body.chars).toHaveLength(1);
    expect(body.holds.map((h: { body: string }) => h.body)).toEqual(['この行', '解決']);
    expect(body.holds[0]).toMatchObject({ charId: ch.id, userName: t.owner.name, resolvedAt: null, replies: [], unread: false });
    expect(body.holds[1].resolvedAt).not.toBeNull();

    await t.repo.updateProject(t.project.id, { guidelines: '記号は字の直前に置く' });
    expect((await get()).body.hasGuidelines).toBe(true);
  });

  it('carries replies and the unread flag, and hides reply names from outsiders', async () => {
    const ch = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '花' }, t.owner.id);
    const base = { projectId: t.project.id, canvasId: t.canvasId };
    const hold = await t.repo.addComment({ ...base, userId: t.owner.id, body: '迷う', targetKind: 'char', targetId: ch.id, asksHelp: true });
    const helper = await seedUser(t.repo, 'helper', '手伝う人');
    await t.repo.setMemberRole(t.project.id, helper.id, 'editor');
    await new Promise((r) => setTimeout(r, 5));
    await t.repo.addComment({ ...base, userId: helper.id, body: '合っています', parentId: hold.id });

    const { body } = await get();
    expect(body.holds).toHaveLength(1);
    expect(body.holds[0].unread).toBe(true);
    expect(body.holds[0].replies).toMatchObject([{ body: '合っています', userName: helper.name }]);

    await t.repo.markCommentRead(t.owner.id, hold.id);
    expect((await get()).body.holds[0].unread).toBe(false);

    anonymous();
    const anon = (await get()).body;
    expect(anon.holds[0].unread).toBe(false);
    expect(anon.holds[0].replies[0].userName).not.toBe(helper.name);
  });

  it('hides worker names from outsiders', async () => {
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
    anonymous();
    const { body } = await get();
    expect(body.holds).toHaveLength(1);
    expect(body.holds[0].userName).not.toBe(t.owner.name);
  });
});
