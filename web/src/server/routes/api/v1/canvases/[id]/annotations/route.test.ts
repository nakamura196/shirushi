/**
 * Bulk import (PUT /canvases/{id}/annotations) keeps per-region field values (kaos.attrs,
 * migration 0026), the same way it keeps per-character ones. Before this, the route read
 * attrs for chars only, so values sent with regions were dropped without an error.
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
import { PUT } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
  await t.repo.updateProject(t.project.id, {
    fields: {
      source: [],
      canvas: [],
      char: [],
      region: [{ label: '人物名', name: null, type: 'text', options: [], default: null, required: false, hint: null }],
      note: [],
    },
  });
});

const put = (body: unknown) => callJson(PUT, { method: 'PUT', params: { id: t.canvasId }, body });

describe('PUT /canvases/{id}/annotations — region attrs', () => {
  it('stores attrs sent with a region, and none for a region without them', async () => {
    const { status } = await put({
      kaos: [
        { b: [1, 2, 30, 40], p: 'kao', s: 0.9, attrs: { 人物名: '金沢貞顕' } },
        { b: [50, 60, 80, 90], p: 'kao', s: 0.5 },
      ],
    });
    expect(status).toBe(200);
    const kaos = await t.repo.listKaos(t.canvasId);
    const byX = new Map(kaos.map((k) => [k.b[0], k]));
    expect(byX.get(1)?.attrs).toEqual({ 人物名: '金沢貞顕' });
    expect(byX.get(50)?.attrs ?? null).toBeNull();
  });

  it('rejects a malformed value, naming the region', async () => {
    const { status, body } = await put({ kaos: [{ b: [1, 2, 30, 40], p: 'kao', attrs: { 人物名: 1 } }] });
    expect(status).toBe(400);
    expect(JSON.stringify(body)).toContain('kaos[0]');
    expect(await t.repo.listKaos(t.canvasId)).toHaveLength(0);
  });
});
