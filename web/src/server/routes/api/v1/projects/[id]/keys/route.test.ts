/**
 * プロジェクトの連携用キー (migrations/0028)。
 *
 * 見たいのは 3 つ。
 *   1. 発行・失効は、そのプロジェクトの owner が画面から (セッションで) するときだけ。
 *   2. キーで読めるのは、そのプロジェクトの書き出しの入口だけ。ほかのプロジェクトは 404、
 *      ほかの入口は 401、読み取り以外は 403。
 *   3. 失効したら、すぐ使えなくなる。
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

import { call, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedProject, seedUser } from '@/storage/testing/harness';
import { GET as exportGet } from '../export/route';
import { GET as rowsGet } from '../export/rows/route';
import { GET as projectGet } from '../route';
import { DELETE, GET, POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const keysOf = (projectId = t.project.id) => callJson(GET, { params: { id: projectId } });

describe('発行・一覧・失効', () => {
  it('owner が発行すると平文は 1 回だけ返り、一覧には名前・発行した人・接頭辞だけが出る', async () => {
    const r = await callJson(POST, { params: { id: t.project.id }, body: { name: '受け入れ側' } });
    expect(r.status).toBe(201);
    expect(r.body.key).toMatch(/^shp_[A-Za-z0-9]{28}$/);
    expect(r.body.keyRow.prefix).toBe(r.body.key.slice(0, 8));

    const list = await keysOf();
    expect(list.status).toBe(200);
    expect(list.body.keys).toHaveLength(1);
    const k = list.body.keys[0];
    expect(k).toMatchObject({ name: '受け入れ側', createdByName: t.owner.name, lastUsedAt: null });
    expect(JSON.stringify(list.body)).not.toContain(r.body.key);
    expect(k).not.toHaveProperty('keyHash');
  });

  it('owner でなければ、一覧も発行もできない (閲覧者・編集者。権限が無いときは 404)', async () => {
    for (const role of ['viewer', 'editor'] as const) {
      const u = await seedUser(t.repo, role);
      await t.repo.setMemberRole(t.project.id, u.id, role);
      t.as(u);
      expect((await keysOf()).status).toBe(404);
      expect((await call(POST, { params: { id: t.project.id }, body: { name: 'x' } })).status).toBe(404);
    }
  });

  it('人の API キーからは発行・失効できない (画面からのみ)', async () => {
    const userKey = await t.issueApiKey(t.owner);
    const r = await call(POST, { params: { id: t.project.id }, body: {}, apiKey: userKey });
    expect(r.status).toBe(403);
    const projectKey = await t.issueProjectKey();
    // 連携用キーはこの入口 (withAuth) をそもそも通らない
    expect((await call(POST, { params: { id: t.project.id }, body: {}, apiKey: projectKey })).status).toBe(401);
  });

  it('失効すると一覧から消え、そのキーはすぐ 401 になる', async () => {
    const r = await callJson(POST, { params: { id: t.project.id }, body: { name: 'x' } });
    const key = r.body.key as string;
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: key })).status).toBe(200);

    const d = await callJson(DELETE, { method: 'DELETE', params: { id: t.project.id }, query: { id: r.body.keyRow.id } });
    expect(d.status).toBe(200);
    expect(d.body.keys).toHaveLength(0);
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: key })).status).toBe(401);
  });

  it('ほかのプロジェクトのキーは、自分のプロジェクトの id を付けても消せない', async () => {
    const b = await seedProject(t.repo, 'b');
    const bKey = await callJson(POST, { params: { id: b.project.id }, body: {} });
    t.as(b.owner);
    expect(bKey.status).toBe(404); // a の owner は b の owner ではない (権限が無ければ 404)
    const made = await callJson(POST, { params: { id: b.project.id }, body: { name: 'b' } });
    t.as(t.owner);
    await call(DELETE, { method: 'DELETE', params: { id: t.project.id }, query: { id: made.body.keyRow.id } });
    t.as(b.owner);
    expect((await keysOf(b.project.id)).body.keys).toHaveLength(1);
  });

  it('プロジェクトを消すとキーも消える', async () => {
    const key = await t.issueProjectKey();
    await t.repo.deleteProject(t.project.id);
    expect(await t.repo.listProjectApiKeys(t.project.id)).toEqual([]);
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: key })).status).toBe(401);
  });
});

describe('連携用キーで読む', () => {
  it('書き出しの入口 (export, export/rows) は読める。人のセッションが無くてもよい', async () => {
    const key = await t.issueProjectKey();
    t.as(null);
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: key })).status).toBe(200);
    // rows は形式が要る。形式が無ければ 400/404 で、401 ではない (= 認証は通っている)
    expect((await call(rowsGet, { params: { id: t.project.id }, apiKey: key })).status).not.toBe(401);
  });

  it('ほかのプロジェクトは 404 (存在も漏らさない)', async () => {
    const b = await seedProject(t.repo, 'b');
    const key = await t.issueProjectKey(b.project.id);
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: key })).status).toBe(404);
  });

  it('書き出し以外の入口は 401', async () => {
    const key = await t.issueProjectKey();
    const r = await callJson(projectGet, { params: { id: t.project.id }, apiKey: key });
    expect(r.status).toBe(401);
    expect(r.body.error).toContain('連携用キー');
  });

  it('読み取り以外は 403', async () => {
    const key = await t.issueProjectKey();
    expect((await call(exportGet, { method: 'POST', params: { id: t.project.id }, apiKey: key })).status).toBe(403);
  });

  it('存在しないキーは 401 (公開プロジェクトでも、未ログイン扱いにしない)', async () => {
    expect((await call(exportGet, { params: { id: t.project.id }, apiKey: 'shp_nope' })).status).toBe(401);
  });

  it('最終利用は記録するが、1 時間以内の呼び出しでは書き直さない (取り込みのページ送りで書き込みを増やさない)', async () => {
    const key = await t.issueProjectKey();
    await call(exportGet, { params: { id: t.project.id }, apiKey: key });
    const [k1] = await t.repo.listProjectApiKeys(t.project.id);
    expect(k1.lastUsedAt).not.toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    await call(exportGet, { params: { id: t.project.id }, apiKey: key });
    const [k2] = await t.repo.listProjectApiKeys(t.project.id);
    expect(k2.lastUsedAt).toBe(k1.lastUsedAt);
  });
});
