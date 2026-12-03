/**
 * Note write API (POST /canvases/{id}/notes, PATCH/DELETE /notes/{id}): permissions, validation,
 * sanitised HTML, "no change = no write and no history", and the history kinds.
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
import { POST } from '../../canvases/[id]/notes/route';
import { DELETE, PATCH } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const create = (body: unknown) => callJson(POST, { method: 'POST', params: { id: t.canvasId }, body });
const patch = (id: string, body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id }, body });
const del = (id: string) => callJson(DELETE, { method: 'DELETE', params: { id } });
const kinds = async () => (await t.repo.listActivity(t.project.id, t.canvasId, 50)).map((e) => e.kind);

describe('POST /canvases/{id}/notes', () => {
  it('creates a polygon note and logs note.add', async () => {
    const { status, body } = await create({
      shape: 'polygon',
      points: [[10, 10], [10, 40], [60, 40], [60, 10]],
      body: '<p>a<script>x</script></p>',
      bodyFormat: 'html',
      tags: ['OCR'],
    });
    expect(status).toBe(201);
    expect(body.note).toMatchObject({ shape: 'polygon', b: [10, 10, 60, 40], body: '<p>a</p>', bodyFormat: 'html', tags: ['OCR'] });
    expect(await kinds()).toEqual(['note.add']);
  });

  it('400 on bad geometry, 404 for viewers (role is not revealed), 401 anonymous', async () => {
    expect((await create({ shape: 'rect', b: [5, 5, 1, 1] })).status).toBe(400);
    const viewer = await seedUser(t.repo, 'viewer-n');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await create({ shape: 'rect', b: [0, 0, 5, 5] })).status).toBe(404);
    anonymous();
    expect((await create({ shape: 'rect', b: [0, 0, 5, 5] })).status).toBe(401);
  });
});

describe('PATCH / DELETE /notes/{id}', () => {
  let id: string;
  beforeEach(async () => {
    id = (await create({ shape: 'rect', b: [0, 0, 20, 20], body: 'x' })).body.note.id;
  });

  it('changes only what is sent and logs the changed keys', async () => {
    const { status, body } = await patch(id, { metadata: [{ label: '種別', value: '朱' }] });
    expect(status).toBe(200);
    expect(body.note).toMatchObject({ body: 'x', metadata: [{ label: '種別', value: '朱' }] });
    const log = await t.repo.listActivity(t.project.id, t.canvasId, 50);
    const edit = log.find((e) => e.kind === 'note.edit');
    expect(edit?.after).toEqual({ metadata: [{ label: '種別', value: '朱' }] });
    expect(edit?.before).toEqual({ metadata: [] });
  });

  it('no change: no write, no history', async () => {
    const before = (await t.repo.findNote(id))!;
    const { body } = await patch(id, { body: 'x', b: [0, 0, 20, 20] });
    expect(body.note.updatedAt).toBe(before.updatedAt);
    expect(await kinds()).toEqual(['note.add']);
  });

  it('rect to polygon and back', async () => {
    const p = await patch(id, { shape: 'polygon', points: [[0, 0], [0, 9], [9, 9]] });
    expect(p.body.note).toMatchObject({ shape: 'polygon', b: [0, 0, 9, 9] });
    const r = await patch(id, { shape: 'rect', b: [1, 1, 5, 5] });
    expect(r.body.note).toMatchObject({ shape: 'rect', points: null, b: [1, 1, 5, 5] });
    expect((await patch(id, { shape: 'rect' })).status).toBe(400);
  });

  it('viewers cannot edit or delete (404, role not revealed); 404 for unknown ids', async () => {
    const viewer = await seedUser(t.repo, 'viewer-m');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await patch(id, { body: 'y' })).status).toBe(404);
    expect((await del(id)).status).toBe(404);
    t.as(t.owner);
    expect((await patch('nope', { body: 'y' })).status).toBe(404);
    expect((await del('nope')).status).toBe(404);
  });

  it('delete removes the row and logs note.delete', async () => {
    expect((await del(id)).status).toBe(200);
    expect(await t.repo.findNote(id)).toBeNull();
    expect(await kinds()).toContain('note.delete');
  });

  it('undo of a delete: POST with provenance brings it back', async () => {
    await patch(id, { provenance: 'auto' });
    await del(id);
    const r = await create({ shape: 'rect', b: [0, 0, 20, 20], body: 'x', provenance: 'auto' });
    expect(r.body.note).toMatchObject({ provenance: 'auto', body: 'x' });
  });
});
