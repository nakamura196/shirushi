/**
 * 書誌メタデータの API (一括投入・1 件ずつ・IIIF から)。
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

import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { canvasUrl, seedCanvas, seedUser } from '@/storage/testing/harness';
import { GET as getCanvasMeta, PUT as putCanvasMeta } from '../../../canvases/[id]/metadata/route';
import { POST as fromIiif } from '../../../sources/[id]/metadata/iiif/route';
import { GET as getSourceMeta } from '../../../sources/[id]/metadata/route';
import { POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const bulk = (body: unknown) => callJson(POST, { method: 'POST', params: { id: t.project.id }, body });

describe('一括投入', () => {
  it('史料とコマに入り、同じものをもう一度流しても書かない', async () => {
    const body = {
      items: [
        { sourceTitle: '史料 A', metadata: [{ label: '請求番号', value: '金文-1' }] },
        {
          imageUrl: t.imageUrl,
          metadata: [{ label: '紙番号', value: '1' }],
          links: [{ label: '金沢文庫 DB', url: 'https://db.example.invalid/1' }],
        },
        { imageUrl: 'https://example.invalid/none.jpg', metadata: [{ label: 'x', value: 'y' }] },
      ],
    };
    const first = await bulk(body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ updated: 2, unchanged: 0 });
    expect(first.body.notFound).toEqual([{ index: 2, key: { imageUrl: 'https://example.invalid/none.jpg' } }]);

    expect((await bulk(body)).body).toMatchObject({ updated: 0, unchanged: 2 });

    const canvas = await callJson(getCanvasMeta, { params: { id: t.canvasId } });
    expect(canvas.body).toEqual({
      metadata: [{ label: '紙番号', value: '1' }],
      links: [{ label: '金沢文庫 DB', url: 'https://db.example.invalid/1' }],
    });
  });

  it('書き込み先の指定が 0 個・2 個なら 400', async () => {
    expect((await bulk({ items: [{ metadata: [] }] })).status).toBe(400);
    expect((await bulk({ items: [{ canvasId: t.canvasId, imageUrl: t.imageUrl }] })).status).toBe(400);
  });

  it('形の誤りは 400 (javascript: のリンクなど)', async () => {
    const r = await bulk({ items: [{ canvasId: t.canvasId, links: [{ label: 'x', url: 'javascript:1' }] }] });
    expect(r.status).toBe(400);
  });

  it('閲覧者は書けない (権限が無いことは 404 で返す)', async () => {
    const viewer = await seedUser(t.repo, 'viewer', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    const r = await bulk({ items: [{ canvasId: t.canvasId, metadata: [{ label: 'a', value: 'b' }] }] });
    expect(r.status).toBe(404);
  });
});

describe('1 件ずつ', () => {
  it('merge は送った項目だけ、replace は丸ごと', async () => {
    const put = (body: unknown) => callJson(putCanvasMeta, { method: 'PUT', params: { id: t.canvasId }, body });
    await put({ metadata: [{ label: 'a', value: '1' }, { label: 'b', value: '2' }] });
    const merged = await put({ metadata: [{ label: 'b', value: '3' }] });
    expect(merged.body).toMatchObject({ metadata: [{ label: 'a', value: '1' }, { label: 'b', value: '3' }], updated: true });

    const replaced = await put({ mode: 'replace', metadata: [{ label: 'c', value: '4' }] });
    expect(replaced.body.metadata).toEqual([{ label: 'c', value: '4' }]);
  });
});

describe('IIIF マニフェストから', () => {
  const iiifCanvas = 'https://example.invalid/iiif/canvas/1';
  const manifest = {
    type: 'Manifest',
    id: 'https://example.invalid/iiif/manifest',
    metadata: [{ label: { ja: ['請求番号'] }, value: { none: ['金文-9'] } }],
    homepage: [{ id: 'https://db.example.invalid/9', label: { ja: ['金沢文庫 DB'] } }],
    items: [
      { id: iiifCanvas, type: 'Canvas', metadata: [{ label: { ja: ['紙番号'] }, value: { none: ['1'] } }] },
      { id: 'https://example.invalid/iiif/canvas/unregistered', type: 'Canvas', metadata: [{ label: 'x', value: 'y' }] },
    ],
  };

  it('史料と、canvas id が一致するコマに入る。人が足した項目は残る', async () => {
    const cid = await seedCanvas(t.repo, t.project.id, t.source.id, t.owner.id, canvasUrl('a', 1), {
      iiifCanvasId: iiifCanvas,
    });
    await callJson(putCanvasMeta, {
      method: 'PUT',
      params: { id: cid },
      body: { metadata: [{ label: '備考', value: '人が足した' }] },
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify(manifest), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const r = await callJson(fromIiif, {
      method: 'POST',
      params: { id: t.source.id },
      body: { manifestUrl: 'https://example.invalid/iiif/manifest' },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ canvasesInManifest: 2, updated: 2 });
    expect(r.body.notFound).toHaveLength(1);

    const source = await callJson(getSourceMeta, { params: { id: t.source.id } });
    expect(source.body).toEqual({
      metadata: [{ label: '請求番号', value: '金文-9' }],
      links: [{ label: '金沢文庫 DB', url: 'https://db.example.invalid/9' }],
    });
    const canvas = await callJson(getCanvasMeta, { params: { id: cid } });
    expect(canvas.body.metadata).toEqual([
      { label: '備考', value: '人が足した' },
      { label: '紙番号', value: '1' },
    ]);
  });

  it('登録元も manifestUrl も無ければ 400、取得に失敗したら 502', async () => {
    expect((await callJson(fromIiif, { method: 'POST', params: { id: t.source.id }, body: {} })).status).toBe(400);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    const r = await callJson(fromIiif, {
      method: 'POST',
      params: { id: t.source.id },
      body: { manifestUrl: 'https://example.invalid/missing' },
    });
    expect(r.status).toBe(502);
  });
});
