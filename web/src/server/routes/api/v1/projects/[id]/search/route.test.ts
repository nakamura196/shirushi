/**
 * 検索 API の「誰が読めるか」。
 *
 * 公開プロジェクトは未ログインでも読める規則 (domain/access.ts) なのに、
 * 検索だけは認証の段で 401 になっていた (2026-09 ペルソナ評価 S-14)。
 * 未ログインを通したことで、限定プロジェクトが漏れないことも併せて押さえる。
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
import { GET } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
  await t.repo.addChar(
    t.canvasId,
    { b: [10, 20, 40, 60], text: '候', provenance: 'fixed', detScore: 0.9 },
    t.owner.id,
  );
});

const search = (opts: { apiKey?: string } = {}) =>
  callJson(GET, { params: { id: t.project.id }, ...opts });

describe('未ログインでの検索', () => {
  it('公開プロジェクトなら検索できる', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status, body } = await search();
    expect(status).toBe(200);
    expect(body.inventory).toEqual(expect.arrayContaining([expect.objectContaining({ text: '候' })]));
  });

  it('限定プロジェクトは 404 (存在も漏らさない)', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'private' });
    anonymous();
    const { status } = await search();
    expect(status).toBe(404);
  });

  it('無効な API キーを付けた時は、公開プロジェクトでも 401 (失効に気づけるように)', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    anonymous();
    const { status } = await search({ apiKey: 'ssk_invalid' });
    expect(status).toBe(401);
  });
});

describe('ログインしての検索', () => {
  it('メンバーは限定プロジェクトでも検索できる', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'private' });
    const { status } = await search();
    expect(status).toBe(200);
  });
});
