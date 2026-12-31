/** Canvas views: who may record, who may read, one row per person, and no trace in the edit history. */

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
import type { Role } from '@/storage/types';
import { GET } from '../../../projects/[id]/views/route';
import { POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const record = (apiKey?: string) => callJson(POST, { method: 'POST', params: { id: t.canvasId }, apiKey });
const list = (query: Record<string, number> = {}) =>
  callJson(GET, { method: 'GET', params: { id: t.project.id }, query });
const member = async (email: string, role: Role) => {
  const u = await seedUser(t.repo, email);
  await t.repo.setMemberRole(t.project.id, u.id, role);
  return u;
};

describe('canvas views', () => {
  it('keeps one row per person and counts the visits', async () => {
    expect((await record()).status).toBe(200);
    await record();
    t.as(await member('e@example.com', 'editor'));
    await record();
    t.as(t.owner);
    const { body } = await list();
    expect(body.nextOffset).toBeNull();
    expect(body.views.map((v: { userId: string; n: number }) => [v.userId === t.owner.id, v.n]).sort()).toEqual([
      [false, 1],
      [true, 2],
    ]);
  });

  it('pages', async () => {
    await record();
    t.as(await member('e@example.com', 'editor'));
    await record();
    t.as(t.owner);
    const first = (await list({ limit: 1 })).body;
    expect(first.views).toHaveLength(1);
    expect(first.nextOffset).toBe(1);
    const second = (await list({ limit: 1, offset: 1 })).body;
    expect(second.views).toHaveLength(1);
    expect(second.nextOffset).toBeNull();
  });

  it('refuses viewers and API keys, and editors cannot read the list', async () => {
    expect((await record(await t.issueApiKey(t.owner))).status).toBe(403);
    t.as(await member('v@example.com', 'viewer'));
    // 404, not 403: the house rule for people who may only read (requireCanvasRole).
    expect((await record()).status).toBe(404);
    t.as(await member('e@example.com', 'editor'));
    expect((await list()).status).toBe(404);
    t.as(t.owner);
    expect((await list()).body.views).toEqual([]);
  });

  it('leaves the edit history and the canvas alone', async () => {
    const before = await t.repo.findCanvas(t.canvasId);
    await record();
    expect(await t.repo.listActivity(t.project.id, t.canvasId, 50)).toEqual([]);
    expect(await t.repo.findCanvas(t.canvasId)).toEqual(before);
  });

  it('goes away with the canvas', async () => {
    await record();
    await t.repo.deleteCanvas(t.canvasId);
    expect((await list()).body.views).toEqual([]);
  });
});
