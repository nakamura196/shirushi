/**
 * GET /api/ui/projects/{id}/holds: the past-holds page's data (lib/views/holds.ts).
 * Public projects show it to anyone, names hidden; members see names.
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
import { GET } from './route';

let t: RouteTest;
beforeEach(async () => {
  t = await createRouteTest();
  const h = await t.repo.addComment({
    projectId: t.project.id, canvasId: t.canvasId, userId: t.owner.id,
    body: '迷った', targetKind: 'char', targetId: 'gone', asksHelp: true,
  });
  await t.repo.setCommentResolved(h.id, true, t.owner.id, null);
});

const get = () => callJson(GET, { params: { id: t.project.id } });

describe('GET /api/ui/projects/{id}/holds', () => {
  it('gives members the holds with names, resolved ones included', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.project).toEqual({ id: t.project.id, title: t.project.title });
    expect(body.truncated).toBe(false);
    expect(body.holds).toHaveLength(1);
    expect(body.holds[0]).toMatchObject({ body: '迷った', userName: t.owner.name, rowText: null });
    expect(body.holds[0].resolvedAt).toBeTruthy();
    // the list carries no replies; each hold's page has them
    expect(body.holds[0].replies).toBeUndefined();
    expect(body.holds[0].lastActivityAt).toBe(body.holds[0].resolvedAt);
  });

  it('shows a public project to anonymous viewers with names hidden', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.holds[0].userName).toBe(OUTSIDER_WORKER_LABEL);
  });

  it('hides a private project from anonymous viewers', async () => {
    anonymous();
    expect((await get()).status).not.toBe(200);
  });
});
