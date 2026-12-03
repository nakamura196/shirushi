/**
 * 書き出しの形式に沿った行を返す経路 (/export/rows) と、既存の /export の応答。
 * 権限・絞り込み・カーソルでのページング・領域の項目が行に出ることを確かめる。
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

import { parseExportProfiles } from '@/domain/exportProfile';
import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedCanvas, seedUser } from '@/storage/testing/harness';
import { GET as EXPORT_GET } from '../route';
import { GET } from './route';

let t: RouteTest;
const extraCanvases: string[] = [];

beforeEach(async () => {
  t = await createRouteTest();
  extraCanvases.length = 0;
  for (const i of [1, 2]) {
    extraCanvases.push(await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, `https://example.invalid/a/${i}.jpg`, { label: `コマ${i}` }));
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
          { header: '種別', source: { type: 'field', name: '種別' } },
          { header: '幅', source: { type: 'width' } },
          { header: '史料', source: { type: 'sourceTitle' } },
        ],
      },
    ]),
  });
  await t.repo.updateProject(t.project.id, {
    fields: { source: [], canvas: [], char: [], region: [{ label: '種別', name: null, type: 'text', options: [], default: '既定', required: false, hint: null }], note: [] },
  });
  const k1 = await t.repo.addKao(t.canvasId, { b: [0, 0, 20, 10], person: 'face', provenance: 'fixed' }, t.owner.id);
  await t.repo.updateKaoAttrs(t.canvasId, [k1.id], { 種別: '正面' }, [], t.owner.id);
  await t.repo.addKao(t.canvasId, { b: [0, 0, 5, 5], person: 'face', provenance: 'rejected', note: '影字' }, t.owner.id);
  await t.repo.addKao(extraCanvases[0], { b: [10, 10, 40, 30], person: 'hand', provenance: 'fixed' }, t.owner.id);
  await t.repo.addKao(extraCanvases[1], { b: [0, 0, 8, 8], person: 'face', provenance: 'fixed' }, t.owner.id);
});

const rows = (query: Record<string, string | number> = {}) =>
  callJson(GET, { params: { id: t.project.id }, query: { profile: 'regions', ...query } });

describe('GET /export/rows', () => {
  it('形式の列に沿った行とヘッダを返す。領域の項目は 1 件 → 既定値の順', async () => {
    const r = await rows();
    expect(r.status).toBe(200);
    expect(r.body.header).toEqual(['画像', 'クラス', '種別', '幅', '史料']);
    expect(r.body.nextAfter).toBeNull();
    const all = r.body.rows as (string | number)[][];
    // 却下は skip で除かれる。3 コマ分で 3 行
    expect(all).toHaveLength(3);
    const byLabel = Object.fromEntries(all.map((x) => [`${x[0]}/${x[1]}`, x]));
    expect(byLabel['オモテ/face']).toEqual(['オモテ', 'face', '正面', 20, '史料 A']);
    expect(byLabel['コマ1/hand'][2]).toBe('既定');
  });

  it('カーソルで続きが取れ、つなぐと全件になる', async () => {
    const seen: unknown[][] = [];
    let after: string | null = null;
    let pages = 0;
    do {
      const r: { status: number; body: { rows: unknown[][]; nextAfter: string | null } } = await rows({ limit: 1, ...(after ? { after } : {}) });
      expect(r.status).toBe(200);
      seen.push(...r.body.rows);
      after = r.body.nextAfter;
      pages += 1;
    } while (after && pages < 10);
    expect(seen).toHaveLength(3);
    // 返したコマが limit ちょうどのページは続きがあるものとして扱うので、最後に空のページが 1 つ付く
    expect(pages).toBe(4);
  });

  it('承認で絞ると、承認済みのコマだけ（承認が無ければ空）', async () => {
    const r = await rows({ approved: 1 });
    expect(r.body.rows).toEqual([]);
  });

  it('形式が無い・指定が無いとエラー', async () => {
    expect((await rows({ profile: 'nope' })).status).toBe(404);
    expect((await callJson(GET, { params: { id: t.project.id } })).status).toBe(400);
  });

  it('メンバーでない人には返さない', async () => {
    t.as(await seedUser(t.repo, 'stranger', '来訪者'));
    expect((await rows()).status).toBeGreaterThanOrEqual(403);
  });

  it('viewer は読める', async () => {
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await rows()).status).toBe(200);
  });
});

describe('GET /export（既存の応答）', () => {
  it('問い合わせの回数はコマの数で増えない。各コマの注記と資料情報は個別に引いた結果と同じ', async () => {
    const prepare = vi.spyOn(t.db, 'prepare');
    const count = async () => {
      prepare.mockClear();
      const r = await callJson(EXPORT_GET, { params: { id: t.project.id }, query: { all: '1', meta: '1' } });
      expect(r.status).toBe(200);
      return { n: prepare.mock.calls.length, body: r.body };
    };
    const few = await count();
    for (let i = 3; i < 15; i++) {
      const id = await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, `https://example.invalid/a/${i}.jpg`, { label: `コマ${i}` });
      await t.repo.addKao(id, { b: [30, 30, 40, 40], person: 'face', provenance: 'fixed' }, t.owner.id);
      await t.repo.addKao(id, { b: [10, 10, 20, 20], person: 'hand', provenance: 'fixed' }, t.owner.id);
    }
    const many = await count();
    expect(many.body.items).toHaveLength(few.body.items.length + 12);
    expect(many.n).toBe(few.n);

    for (const item of many.body.items as { canvasId: string; kaos: { p: string }[]; sourceId: string }[]) {
      expect(item.kaos.map((k) => k.p)).toEqual((await t.repo.listKaos(item.canvasId)).map((k) => k.person));
      expect(item.sourceId).toBe(t.source.id);
    }
    expect(many.body.sources[t.source.id].title).toBe(t.source.title);
  });

  it('形は変わらず、領域の attrs が足される', async () => {
    const r = await callJson(EXPORT_GET, { params: { id: t.project.id } });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['items', 'nextAfter']);
    const item = r.body.items.find((i: { canvasId: string }) => i.canvasId === t.canvasId);
    // iiifWidth / iiifHeight (IIIF 配信の原寸) は 2026-11 に足した。足すだけで、既存の項目は変えない
    expect(Object.keys(item).sort()).toEqual([
      'canvasId', 'chars', 'height', 'iiifCanvasId', 'iiifHeight', 'iiifWidth', 'imageUrl', 'kaos', 'label', 'sha256', 'width',
    ]);
    const withAttrs = item.kaos.find((k: { attrs?: unknown }) => k.attrs);
    expect(withAttrs).toMatchObject({ p: 'face', st: 'fixed', attrs: { 種別: '正面' } });
    // 項目が無い領域には attrs のキー自体が無い
    expect(item.kaos.some((k: Record<string, unknown>) => !('attrs' in k))).toBe(true);
  });
});
