/**
 * 領域の項目 (kaos.attrs, migration 0026) の HTTP としての振る舞い。
 * 権限・不正な ID・履歴 (kao.attrs)・provenance を動かさないこと。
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
import { PATCH, POST } from './route';

let t: RouteTest;
let kaoId: string;

beforeEach(async () => {
  t = await createRouteTest();
  await t.repo.updateProject(t.project.id, {
    fields: {
      source: [],
      canvas: [],
      char: [],
      region: [
        { label: '種別', name: null, type: 'choice', options: ['正', '略'], default: null, required: false, hint: null },
        { label: '備考', name: null, type: 'text', options: [], default: null, required: false, hint: null },
      ],
      note: [],
    },
  });
  kaoId = (await t.repo.addKao(t.canvasId, { b: [1, 2, 30, 40], person: '義満', provenance: 'auto' }, t.owner.id)).id;
});

const patch = (body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id: t.canvasId }, body });

describe('PATCH /canvases/{id}/kaos', () => {
  it('項目を入れ、provenance は動かず、履歴は kao.attrs 1 件', async () => {
    const { status, body } = await patch({ ids: [kaoId], attrs: { 備考: '左', 種別: '正' } });
    expect(status).toBe(200);
    expect(body.kaos).toHaveLength(1);
    expect(body.kaos[0]).toMatchObject({ provenance: 'auto', person: '義満', attrs: { 備考: '左', 種別: '正' } });
    const log = await t.repo.listActivity(t.project.id, t.canvasId, 50);
    expect(log.filter((e) => e.kind === 'kao.attrs')).toHaveLength(1);
  });

  it('値が変わらなければ書かず、空の応答', async () => {
    await patch({ ids: [kaoId], attrs: { 備考: '左' } });
    const again = await patch({ ids: [kaoId], attrs: { 備考: '左' } });
    expect(again.body.kaos).toEqual([]);
  });

  it('選択肢に無い値でも保存はできるが、形の誤りは 400', async () => {
    expect((await patch({ ids: [], attrs: { 備考: 'x' } })).status).toBe(400);
    expect((await patch({ ids: [kaoId], attrs: 'x' })).status).toBe(400);
    expect((await patch({ ids: [kaoId], attrs: { 備考: 1 } })).status).toBe(400);
  });

  it('このコマの領域でない ID が混ざると 400 で何も書かない', async () => {
    const r = await patch({ ids: [kaoId, 'nope'], attrs: { 備考: 'x' } });
    expect(r.status).toBe(400);
    expect((await t.repo.listKaos(t.canvasId))[0].attrs).toBeNull();
  });

  it('viewer は直せない', async () => {
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await patch({ ids: [kaoId], attrs: { 備考: 'x' } })).status).toBeGreaterThanOrEqual(403);
    expect((await t.repo.listKaos(t.canvasId))[0].attrs).toBeNull();
  });
});

describe('POST /canvases/{id}/kaos — 消した領域を戻す', () => {
  it('attrs を持って戻せる', async () => {
    const r = await callJson(POST, { params: { id: t.canvasId }, body: { b: [5, 5, 50, 50], p: 'x', attrs: { 備考: '戻した' } } });
    expect(r.status).toBe(201);
    expect(r.body.kao.attrs).toEqual({ 備考: '戻した' });
  });
});
