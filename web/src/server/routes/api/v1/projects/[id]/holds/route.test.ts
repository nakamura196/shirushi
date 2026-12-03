/**
 * GET /api/v1/projects/{id}/holds — the past-holds list.
 *
 * What matters: resolved holds are listed with their replies and resolution note, the status filter
 * works, and outsiders on a public project see the discussion without the workers' names.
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
import { OUTSIDER_WORKER_LABEL } from '@/lib/worker-names';
import { seedUser } from '@/storage/testing/harness';
import { GET } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const list = (query: Record<string, string> = {}) => callJson(GET, { params: { id: t.project.id }, query });

async function seedHolds() {
  const char = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '侯' }, t.owner.id);
  const base = { projectId: t.project.id, canvasId: t.canvasId, userId: t.owner.id };
  const open = await t.repo.addComment({ ...base, body: '未解決の保留', targetKind: 'char', targetId: char.id, asksHelp: true });
  const done = await t.repo.addComment({ ...base, body: '解いた保留', targetKind: 'char', targetId: char.id, asksHelp: true });
  await t.repo.addComment({ ...base, body: '返信です', parentId: done.id });
  await t.repo.setCommentResolved(done.id, true, t.owner.id, '底本どおり');
  await t.repo.addComment({ ...base, body: 'ただのコメント' });
  return { open, done };
}

describe('GET /api/v1/projects/{id}/holds', () => {
  it('lists open and resolved holds with replies and the resolution note', async () => {
    const { open, done } = await seedHolds();
    const { status, body } = await list();
    expect(status).toBe(200);
    expect(body.holds.map((h: any) => h.id).sort()).toEqual([open.id, done.id].sort());
    const d = body.holds.find((h: any) => h.id === done.id);
    expect(d).toMatchObject({ resolution: '底本どおり', rowText: '侯', rowNumber: 1, replyCount: 1 });
    expect(d.replies.map((r: any) => r.body)).toEqual(['返信です']);
  });

  it('filters by status', async () => {
    const { open, done } = await seedHolds();
    expect((await list({ status: 'open' })).body.holds.map((h: any) => h.id)).toEqual([open.id]);
    expect((await list({ status: 'resolved' })).body.holds.map((h: any) => h.id)).toEqual([done.id]);
    expect((await list({ status: 'nope' })).status).toBe(400);
  });

  it('shows outsiders on a public project the holds without names', async () => {
    await seedHolds();
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    t.as(await seedUser(t.repo, 'outsider', '通りすがり'));
    const { status, body } = await list();
    expect(status).toBe(200);
    expect(body.holds).toHaveLength(2);
    for (const h of body.holds) {
      expect(h.userName).toBe(OUTSIDER_WORKER_LABEL);
      for (const r of h.replies) expect(r.userName).toBe(OUTSIDER_WORKER_LABEL);
    }
  });

  it('hides a private project from outsiders (404) and asks for credentials (401)', async () => {
    t.as(await seedUser(t.repo, 'outsider', '通りすがり'));
    expect((await list()).status).toBe(404);
    anonymous();
    expect((await list()).status).toBe(401);
  });
});
