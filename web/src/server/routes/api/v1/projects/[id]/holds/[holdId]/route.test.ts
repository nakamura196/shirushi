/**
 * GET /api/v1/projects/{id}/holds/{holdId} — one hold with its replies, the row's box and the page image.
 *
 * What matters: only holds of this project are found (not replies or plain comments), and outsiders
 * on a public project see the exchange without the workers' names.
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
let holdId: string;
let replyId: string;

beforeEach(async () => {
  t = await createRouteTest();
  const char = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '侯' }, t.owner.id);
  const base = { projectId: t.project.id, canvasId: t.canvasId, userId: t.owner.id };
  const h = await t.repo.addComment({ ...base, body: '迷った', targetKind: 'char', targetId: char.id, asksHelp: true });
  const r = await t.repo.addComment({ ...base, body: '返信です', parentId: h.id });
  await t.repo.setCommentResolved(h.id, true, t.owner.id, '底本どおり');
  holdId = h.id;
  replyId = r.id;
});

const get = (id: string) => callJson(GET, { params: { id: t.project.id, holdId: id } });

describe('GET /api/v1/projects/{id}/holds/{holdId}', () => {
  it('returns the hold with replies, resolution, row and image', async () => {
    const { status, body } = await get(holdId);
    expect(status).toBe(200);
    expect(body.hold).toMatchObject({
      id: holdId, body: '迷った', userName: t.owner.name, resolution: '底本どおり',
      rowText: '侯', rowNumber: 1, rowBox: [1, 2, 3, 4], replyCount: 1,
    });
    expect(body.hold.replies.map((r: any) => r.body)).toEqual(['返信です']);
    expect(body.hold.imageUrl).toBeTruthy();
  });

  it('404s for a reply or an unknown id', async () => {
    expect((await get(replyId)).status).toBe(404);
    expect((await get('nope')).status).toBe(404);
  });

  it('shows outsiders on a public project the exchange without names', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    t.as(await seedUser(t.repo, 'outsider', '通りすがり'));
    const { status, body } = await get(holdId);
    expect(status).toBe(200);
    expect(body.hold.userName).toBe(OUTSIDER_WORKER_LABEL);
    expect(body.hold.replies[0].userName).toBe(OUTSIDER_WORKER_LABEL);
  });

  it('hides a private project from outsiders (404) and asks for credentials (401)', async () => {
    t.as(await seedUser(t.repo, 'outsider', '通りすがり'));
    expect((await get(holdId)).status).toBe(404);
    anonymous();
    expect((await get(holdId)).status).toBe(401);
  });
});
