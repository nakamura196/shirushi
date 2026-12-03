/**
 * GET /api/ui/projects/{id}/review: the review page's data in one request (lib/views/review.ts).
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

describe('GET /api/ui/projects/{id}/review', () => {
  it('returns the project, an empty queue, totals and the viewer flags', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.project.id).toBe(t.project.id);
    expect(body.queue).toEqual([]);
    expect(body.help).toEqual([]);
    expect(body.totals).toMatchObject({ approved: 0, needsReview: 0 });
    expect(body.totals.total).toBeGreaterThan(0);
    expect(body.viewer).toMatchObject({ role: 'owner', canReview: true, isOwner: true });
  });

  it('hides worker names in help requests from outsiders', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    await t.repo.addComment({
      projectId: t.project.id,
      canvasId: t.canvasId,
      userId: t.owner.id,
      body: '見てください',
      asksHelp: true,
    });
    const own = await get();
    expect(own.body.help).toHaveLength(1);
    expect(own.body.help[0].userName).toBe(t.owner.name);
    anonymous();
    const { body } = await get();
    expect(body.help).toHaveLength(1);
    expect(body.help[0].userName).not.toBe(t.owner.name);
  });
});

describe('GET /api/ui/projects/{id}/review — access', () => {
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
