/**
 * Comment PATCH / DELETE and POST .../read: resolution note, replies cannot be resolved,
 * a hold other people answered is owner-only to delete, and the read endpoint.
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

import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedUser } from '@/storage/testing/harness';
import type { Comment, User } from '@/storage/types';
import { DELETE, PATCH } from './route';
import { POST as READ } from './read/route';

let t: RouteTest;
let editor: User;
let hold: Comment;
let reply: Comment;

beforeEach(async () => {
  t = await createRouteTest();
  editor = await seedUser(t.repo, 'ed', '編集者');
  await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
  const base = { projectId: t.project.id, canvasId: t.canvasId };
  hold = await t.repo.addComment({ ...base, userId: editor.id, body: '迷う', asksHelp: true });
  await new Promise((r) => setTimeout(r, 5));
  reply = await t.repo.addComment({ ...base, userId: t.owner.id, body: '合っています', parentId: hold.id });
});

const patch = (id: string, body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id }, body });
const del = (id: string) => callJson(DELETE, { method: 'DELETE', params: { id } });
const read = (id: string) => callJson(READ, { method: 'POST', params: { id }, body: {} });

describe('PATCH resolution', () => {
  it('stores a trimmed resolution with resolved: true and clears it on reopen', async () => {
    const { status, body } = await patch(hold.id, { resolved: true, resolution: '  原本どおり ' });
    expect(status).toBe(200);
    expect(body.comment).toMatchObject({ resolution: '原本どおり' });
    expect(body.comment.resolvedAt).not.toBeNull();
    const reopened = (await patch(hold.id, { resolved: false, resolution: 'x' })).body.comment;
    expect(reopened).toMatchObject({ resolution: null, resolvedAt: null });
  });

  it('rejects a resolution over 500 characters and a non-string', async () => {
    expect((await patch(hold.id, { resolved: true, resolution: 'あ'.repeat(501) })).status).toBe(400);
    expect((await patch(hold.id, { resolved: true, resolution: 5 })).status).toBe(400);
  });

  it('replies cannot be resolved', async () => {
    expect((await patch(reply.id, { resolved: true })).status).toBe(400);
  });
});

describe('DELETE', () => {
  it('a hold with replies from others is owner-only (409 for the author)', async () => {
    t.as(editor);
    const r = await del(hold.id);
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('owner');
    t.as(t.owner);
    expect((await del(hold.id)).status).toBe(200);
    expect(await t.repo.findComment(reply.id)).toBeNull();
  });

  it('a hold with no replies from others can be deleted by its author', async () => {
    const lone = await t.repo.addComment({ projectId: t.project.id, canvasId: t.canvasId, userId: editor.id, body: '一人', asksHelp: true });
    t.as(editor);
    expect((await del(lone.id)).status).toBe(200);
  });
});

describe('POST /comments/{id}/read', () => {
  it('marks the thread read for the caller', async () => {
    expect(await t.repo.listUnreadThreads(editor.id, t.project.id)).toHaveLength(1);
    t.as(editor);
    expect((await read(hold.id)).status).toBe(200);
    expect(await t.repo.listUnreadThreads(editor.id, t.project.id)).toEqual([]);
  });

  it('rejects replies (400) and unknown ids (404)', async () => {
    expect((await read(reply.id)).status).toBe(400);
    expect((await read('nope')).status).toBe(404);
  });
});
