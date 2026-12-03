/**
 * /export-profiles/{profileId}/pages（JSON:API ＋ cursor-pagination）。
 * 要は「受け取る側が、返ってきたコマごとに行を置き換えるだけで、全件も差分も追える」こと。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/storage', () => ({
  getRepository: async () => (await import('@/lib/testing/route-harness')).routeState.repo,
}));
vi.mock('@/auth/session', () => ({
  readSession: async () => ({
    userId: (await import('@/lib/testing/route-harness')).routeState.userId,
    sessionVersion: 0,
  }),
}));

import { parseExportProfiles } from '@/domain/exportProfile';
import { call, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedCanvas, seedUser } from '@/storage/testing/harness';
import { GET } from './route';

const CURSOR = 'https://jsonapi.org/profiles/ethanresnick/cursor-pagination/';

let t: RouteTest;
let canvases: string[]; // t.canvasId, extra1, extra2, empty（注記なし）
let clock: number;

/** 時刻を 1 秒ずつ進める。同じミリ秒に重なって順序が不定になるのを避ける。 */
const tick = () => {
  clock += 1000;
  vi.setSystemTime(clock);
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock = Date.parse('2026-11-01T00:00:00Z');
  vi.setSystemTime(clock);
  t = await createRouteTest();
  canvases = [t.canvasId];
  for (const i of [1, 2, 3]) {
    tick();
    canvases.push(await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, `https://example.invalid/a/${i}.jpg`, { label: `コマ${i}` }));
  }
  await t.repo.updateProject(t.project.id, {
    exportProfiles: parseExportProfiles([
      {
        id: 'regions',
        name: '領域',
        unit: 'region',
        skip: ['rejected'],
        columns: [
          { header: '画像', source: { type: 'canvasLabel' } },
          { header: 'クラス', source: { type: 'text' } },
          { header: '幅', source: { type: 'width' } },
        ],
      },
    ]),
  });
  tick();
  await t.repo.addKao(canvases[0], { b: [0, 0, 20, 10], person: 'face', provenance: 'fixed' }, t.owner.id);
  await t.repo.addKao(canvases[0], { b: [0, 0, 5, 5], person: 'face', provenance: 'rejected' }, t.owner.id);
  tick();
  await t.repo.addKao(canvases[1], { b: [10, 10, 40, 30], person: 'hand', provenance: 'fixed' }, t.owner.id);
  tick();
  await t.repo.addKao(canvases[2], { b: [0, 0, 8, 8], person: 'face', provenance: 'fixed' }, t.owner.id);
  // canvases[3] は注記なし
  tick();
});

afterEach(() => {
  vi.useRealTimers();
});

type Page = { status: number; body: any };
const pages = (query: Record<string, string | number> = {}, profile = 'regions'): Promise<Page> =>
  callJson(GET, { params: { id: t.project.id, profileId: profile }, query });

/** 受け取る側の規則どおりに、next を辿って全部集める。 */
async function walk(query: Record<string, string | number> = {}) {
  const store = new Map<string, unknown[][]>();
  const seen: string[] = [];
  let q = query;
  let last = '';
  for (let n = 0; n < 20; n++) {
    const r = await pages(q);
    expect(r.status).toBe(200);
    for (const d of r.body.data) {
      seen.push(d.id);
      if (d.attributes.rows.length === 0) store.delete(d.id);
      else store.set(d.id, d.attributes.rows);
      last = d.meta.page.cursor;
    }
    if (!r.body.links.next) break;
    q = { ...query, 'page[after]': last };
  }
  return { store, seen, last };
}

describe('GET /export-profiles/{profileId}/pages', () => {
  it('JSON:API の形で、コマごとに今の行を全部返す（確認済みだけ、skip は除く）', async () => {
    const res = await call(GET, { params: { id: t.project.id, profileId: 'regions' } });
    expect(res.headers.get('content-type')).toBe(`application/vnd.api+json; profile="${CURSOR}"`);
    const body = await res.json();
    expect(body.jsonapi).toEqual({ version: '1.1', profile: [CURSOR] });
    expect(body.meta).toEqual({ header: ['画像', 'クラス', '幅'], unit: 'region' });
    expect(body.data).toHaveLength(4);
    expect(body.links.next).toBeNull();
    const byId = Object.fromEntries(body.data.map((d: any) => [d.id, d]));
    expect(byId[canvases[0]]).toMatchObject({
      type: 'pages',
      attributes: { label: 'オモテ', sourceId: t.source.id, status: 'in_progress', rows: [['オモテ', 'face', 20]] },
    });
    expect(Object.keys(byId[canvases[0]].attributes).sort()).toEqual(
      ['iiifCanvasId', 'imageUrl', 'label', 'revision', 'rows', 'sortOrder', 'sourceId', 'status', 'updatedAt'],
    );
    expect(typeof byId[canvases[0]].meta.page.cursor).toBe('string');
    // 注記の無いコマも rows: [] で返る（受け取る側が消せるように）。印は付かない
    expect(byId[canvases[3]].attributes.rows).toEqual([]);
    expect(byId[canvases[3]].meta.deleted).toBeUndefined();
    // 更新の古い順
    const times = body.data.map((d: any) => d.attributes.updatedAt);
    expect(times).toEqual([...times].sort());
  });

  it('page[size] で区切り、next を辿ると全コマをちょうど 1 回ずつ取れる', async () => {
    const first = await pages({ 'page[size]': 2 });
    expect(first.body.data).toHaveLength(2);
    expect(first.body.links.next).toContain('page%5Bafter%5D=');
    expect(first.body.links.next).toContain('page%5Bsize%5D=2');
    const w = await walk({ 'page[size]': 2 });
    expect(w.seen.sort()).toEqual([...canvases].sort());
    expect(w.store.size).toBe(3);
  });

  it('filter[updatedSince] は指定時刻以降（その時刻を含む）に更新されたコマだけ', async () => {
    const all = (await pages()).body.data;
    const since = all[2].attributes.updatedAt;
    const r = await pages({ 'filter[updatedSince]': since });
    expect(r.body.data.map((d: any) => d.id)).toEqual(all.slice(2).map((d: any) => d.id));
    // 時刻の書き方は ISO 8601 なら何でもよい（UTC にそろえる）
    const r2 = await pages({ 'filter[updatedSince]': since.replace('Z', '+00:00') });
    expect(r2.body.data).toHaveLength(r.body.data.length);
    expect((await pages({ 'filter[updatedSince]': '2099-01-01T00:00:00Z' })).body.data).toEqual([]);
  });

  it('歩き終えたあとに編集したコマは、最後のカーソルの続きにも updatedSince にも再び現れる', async () => {
    const w = await walk({ 'page[size]': 2 });
    tick();
    const walkEnd = new Date(clock).toISOString();
    await t.repo.addKao(canvases[1], { b: [1, 1, 9, 9], person: 'face', provenance: 'fixed' }, t.owner.id);
    const r = await pages({ 'page[after]': w.last });
    expect(r.body.data.map((d: any) => d.id)).toEqual([canvases[1]]);
    expect(r.body.data[0].attributes.rows).toHaveLength(2);
    const r2 = await pages({ 'filter[updatedSince]': walkEnd });
    expect(r2.body.data.map((d: any) => d.id)).toEqual([canvases[1]]);
  });

  it('字の確認（承認の取り消しを含む）だけでもコマが現れる = 注記の変更は updated_at を進める', async () => {
    const before = (await pages()).body.data.find((d: any) => d.id === canvases[2]).attributes.updatedAt;
    tick();
    const [kao] = await t.repo.listKaos(canvases[2]);
    await t.repo.updateKao(kao.id, { person: 'hand' }, t.owner.id);
    const after = (await pages()).body.data.find((d: any) => d.id === canvases[2]);
    expect(after.attributes.updatedAt > before).toBe(true);
    expect(after.attributes.rows[0][1]).toBe('hand');
  });

  it('コマを削除すると、削除の印つきで rows: [] が返る。再び取り込むと元に戻る', async () => {
    const w = await walk();
    tick();
    await t.repo.deleteCanvas(canvases[1]);
    const r = await pages({ 'page[after]': w.last });
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0]).toMatchObject({
      type: 'pages',
      id: canvases[1],
      attributes: { rows: [] },
      meta: { deleted: true },
    });
    expect(Object.keys(r.body.data[0].attributes).sort()).toEqual(['rows', 'updatedAt']);
    // 全件の歩きにも、削除の印だけが残る（生きているコマとしては出ない）
    const all = (await pages()).body.data;
    expect(all.filter((d: any) => d.id === canvases[1]).map((d: any) => d.meta.deleted)).toEqual([true]);

    tick();
    await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, 'https://example.invalid/a/1.jpg', { id: canvases[1], label: 'コマ1' });
    const again = (await pages()).body.data.filter((d: any) => d.id === canvases[1]);
    expect(again).toHaveLength(1);
    expect(again[0].meta.deleted).toBeUndefined();
  });

  it('filter[approved]=true は承認されていないコマを withheld の印つき rows: [] で返す', async () => {
    const r = await pages({ 'filter[approved]': 'true' });
    expect(r.body.data).toHaveLength(4);
    for (const d of r.body.data) {
      expect(d.attributes.rows).toEqual([]);
      expect(d.meta.withheld).toBe(true);
    }
    // 承認すると行が出る
    tick();
    const reviewer = await seedUser(t.repo, 'rev', '査読者');
    await t.repo.setMemberRole(t.project.id, reviewer.id, 'reviewer');
    await t.repo.setCanvasReview(canvases[0], 'approved', reviewer.id, reviewer.id);
    const r2 = await pages({ 'filter[approved]': 'true' });
    const d0 = r2.body.data.find((d: any) => d.id === canvases[0]);
    expect(d0.attributes.rows).toEqual([['オモテ', 'face', 20]]);
    expect(d0.meta.withheld).toBeUndefined();
    expect(r2.body.data.filter((d: any) => d.meta.withheld)).toHaveLength(3);
    // false（既定）では承認に関係なく出る
    expect((await pages({ 'filter[approved]': 'false' })).body.data.every((d: any) => !d.meta.withheld)).toBe(true);
  });

  describe('エラーは JSON:API の形', () => {
    const expectError = (r: Page, status: number) => {
      expect(r.status).toBe(status);
      expect(r.body.errors).toHaveLength(1);
      expect(r.body.errors[0].status).toBe(String(status));
      expect(typeof r.body.errors[0].title).toBe('string');
      expect(typeof r.body.errors[0].detail).toBe('string');
    };

    it('page[size] が上限を超えると、プロファイルの max-size-exceeded', async () => {
      const r = await pages({ 'page[size]': 201 });
      expectError(r, 400);
      expect(r.body.errors[0].links.type).toEqual([`${CURSOR}max-size-exceeded`]);
      expect(r.body.errors[0].meta).toEqual({ page: { maxSize: 200 } });
      expect(r.body.errors[0].source).toEqual({ parameter: 'page[size]' });
      expect((await pages({ 'page[size]': 200 })).status).toBe(200);
    });

    it('page[size] が整数でない・0 は 400', async () => {
      expectError(await pages({ 'page[size]': 0 }), 400);
      expectError(await pages({ 'page[size]': 'abc' }), 400);
    });

    it('page[before] は unsupported-pagination', async () => {
      const r = await pages({ 'page[before]': 'x' });
      expectError(r, 400);
      expect(r.body.errors[0].links.type).toEqual([`${CURSOR}unsupported-pagination`]);
    });

    it('page[after] が壊れている・sort が未対応・未知の query・日時や真偽が不正は 400', async () => {
      expectError(await pages({ 'page[after]': '!!!' }), 400);
      expectError(await pages({ sort: '-updatedAt' }), 400);
      expectError(await pages({ sort: 'label' }), 400);
      expectError(await pages({ 'filter[label]': 'x' }), 400);
      expectError(await pages({ foo: 'x' }), 400);
      expectError(await pages({ 'filter[updatedSince]': 'きのう' }), 400);
      expectError(await pages({ 'filter[approved]': '1' }), 400);
      expect((await pages({ sort: 'updatedAt' })).status).toBe(200);
    });

    it('形式が無ければ 404', async () => {
      expectError(await pages({}, 'nope'), 404);
    });

    it('メンバーでない人には 404 を JSON:API の形で返す', async () => {
      t.as(await seedUser(t.repo, 'stranger', '来訪者'));
      expectError(await pages(), 404);
    });

    it('ログインもキーも無いときの 401 も JSON:API の形', async () => {
      t.as(null);
      const res = await call(GET, { params: { id: t.project.id, profileId: 'regions' } });
      expect(res.headers.get('content-type')).toBe(`application/vnd.api+json; profile="${CURSOR}"`);
      expectError({ status: res.status, body: await res.json() }, 401);
    });

    it('間違ったキーの 401、書き込みの 403 も JSON:API の形', async () => {
      t.as(null);
      expectError(await callJson(GET, { params: { id: t.project.id, profileId: 'regions' }, apiKey: 'shp_nope' }), 401);
      const key = await t.issueProjectKey();
      expectError(
        await callJson(GET, { params: { id: t.project.id, profileId: 'regions' }, apiKey: key, method: 'POST', body: {} }),
        403,
      );
    });

    it('viewer は読める', async () => {
      const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
      await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
      t.as(viewer);
      expect((await pages()).status).toBe(200);
    });
  });
});
