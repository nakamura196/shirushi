/**
 * Contract test for the anno-compatible read API (GET /api/annotations).
 *
 * The fixture `src/domain/__fixtures__/anno-annotations-response.json` has the shape anno's code produces
 * (iiif-annotator: route.ts `{ userId, annotations: [{ manifestId, items }] }`, store.ts `serializeItem`,
 * annotationConverter.ts `convertTarget` / `xywhToSvgPath`). It is built from that code and its docs, not
 * from Firestore. The polygon item follows anno's own example (docs/rotated-annotation.ja.md) and bbox rule.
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

import { createHash } from 'node:crypto';

import fixture from '@/domain/__fixtures__/anno-annotations-response.json';
import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedCanvas, seedUser } from '@/storage/testing/harness';
import { DELETE, GET, POST, PUT } from './route';
import { GET as getById, PUT as putById } from './[id]/route';

const MANIFEST = 'https://example.org/iiif/m1/manifest.json';
const CANVAS = 'https://example.org/iiif/m1/canvas/1';
const UID = 'FirebaseUidAbc123';
const [rectFx, polyFx] = fixture.annotations[0].items;

let t: RouteTest;
let canvasDbId: string;
/** anno's real key scheme: SHA-256 hex of the plaintext key, no prefix. */
const ANNO_KEY = 'a'.repeat(64);
const annoHash = createHash('sha256').update(ANNO_KEY).digest('hex');

async function seedFixtureNotes(opts: { iiifWidth?: number; iiifHeight?: number } = {}) {
  const src = await t.repo.createSource({ projectId: t.project.id, title: 'm1', sourceUrl: MANIFEST, sourceType: 'iiif' });
  canvasDbId = await seedCanvas(t.repo, t.project.id, src.id, t.owner.id, 'https://example.org/img/1.jpg', {
    iiifCanvasId: CANVAS,
    width: 20000,
    height: 30000,
    ...opts,
  });
  await t.repo.bulkInsertNotes(
    canvasDbId,
    t.project.id,
    [
      {
        shape: 'rect',
        b: [100, 200, 400, 600],
        body: '<p>百鬼夜行</p>',
        bodyFormat: 'html',
        metadata: [{ label: '種別', value: '朱' }],
        tags: ['OCR'],
        provenance: 'imported',
        sourceRef: rectFx.id,
        createdAt: rectFx.created!,
        updatedAt: rectFx.modified!,
      },
      {
        shape: 'polygon',
        points: [[9034.61, 15828.17], [10261.06, 15835.12], [10262.08, 15596.18], [9030.33, 15590.72]],
        body: '傾いた文字',
        provenance: 'imported',
        sourceRef: polyFx.id,
        createdAt: polyFx.created!,
        updatedAt: polyFx.modified!,
      },
    ],
    t.owner.id,
  );
}

beforeEach(async () => {
  t = await createRouteTest();
  // The owner is a migrated anno user: their Firebase uid is what anno called userId.
  await t.db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').bind(`firebase:${UID}`, t.owner.id).run();
  t.owner = (await t.repo.findUser(t.owner.id))!;
  await seedFixtureNotes();
  await t.repo.importLegacyApiKey({ userId: t.owner.id, hash: annoHash, label: 'anno (kojima)' });
});

const get = (query: Record<string, string>, apiKey: string | null = ANNO_KEY) =>
  callJson(GET, { query, apiKey: apiKey ?? undefined });

describe('contract with anno', () => {
  it('manifestIds: same JSON as anno, field for field', async () => {
    const r = await get({ manifestIds: MANIFEST });
    expect(r.status).toBe(200);
    // Order of items differs in anno (shard order); Studio orders by y1, x1. Compare as sets by id.
    const byId = (a: any[]) => Object.fromEntries(a.map((x) => [x.id, x]));
    expect(Object.keys(r.body)).toEqual(Object.keys(fixture));
    expect(r.body.userId).toBe(fixture.userId);
    expect(r.body.annotations).toHaveLength(1);
    expect(r.body.annotations[0].manifestId).toBe(MANIFEST);
    expect(byId(r.body.annotations[0].items)).toEqual(byId(fixture.annotations[0].items));
  });

  it('every item has exactly anno\'s keys (optional ones only when set)', async () => {
    const r = await get({ manifestIds: MANIFEST });
    const keys = (x: object) => Object.keys(x).sort();
    const [a, b] = r.body.annotations[0].items;
    const rect = a.id === rectFx.id ? a : b;
    const poly = a.id === rectFx.id ? b : a;
    expect(keys(rect)).toEqual(keys(rectFx));
    expect(keys(poly)).toEqual(keys(polyFx));
    expect(keys(rect.target)).toEqual(['selector', 'source']);
    expect(keys(rect.target.source)).toEqual(['id', 'partOf', 'type']);
  });
});

describe('canvas coordinates', () => {
  it('multiplies by iiif size / image size (the thumbnail-fix scale)', async () => {
    // Re-register the canvas as imported at half size: image 10000x15000, IIIF/canvas 20000x30000.
    await t.db.prepare('UPDATE canvases SET width = 10000, height = 15000, iiif_width = 20000, iiif_height = 30000 WHERE id = ?').bind(canvasDbId).run();
    await t.db.prepare('DELETE FROM notes WHERE canvas_id = ?').bind(canvasDbId).run();
    await t.repo.createNote(canvasDbId, t.project.id, { shape: 'rect', b: [50, 100, 200, 300] }, t.owner.id);
    const r = await get({ manifestIds: MANIFEST });
    const sel = r.body.annotations[0].items[0].target.selector;
    expect(sel[0].value).toBe('xywh=100,200,300,400');
  });
});

describe('parameters', () => {
  it('canvasId narrows to one canvas; unknown canvas gives an empty entry', async () => {
    expect((await get({ manifestIds: MANIFEST, canvasId: CANVAS })).body.annotations[0].items).toHaveLength(2);
    expect((await get({ manifestIds: MANIFEST, canvasId: 'nope' })).body.annotations[0].items).toEqual([]);
  });

  it('tag include / exclude, anno grammar', async () => {
    const only = await get({ manifestIds: MANIFEST, tag: 'OCR' });
    expect(only.body.annotations[0].items.map((i: any) => i.id)).toEqual([rectFx.id]);
    const not = await get({ manifestIds: MANIFEST, tag: '-OCR' });
    expect(not.body.annotations[0].items.map((i: any) => i.id)).toEqual([polyFx.id]);
  });

  it('unknown manifest gives an empty entry, several manifests keep request order', async () => {
    const r = await get({ manifestIds: `https://nowhere.example/m, ${MANIFEST}` });
    expect(r.body.annotations.map((a: any) => a.manifestId)).toEqual(['https://nowhere.example/m', MANIFEST]);
    expect(r.body.annotations[0].items).toEqual([]);
  });

  it('mine=1 and summary=1', async () => {
    const mine = await get({ mine: '1' });
    expect(mine.body.userId).toBe(UID);
    expect(mine.body.items).toHaveLength(2);
    const sum = await get({ summary: '1' });
    expect(sum.body).toEqual({ userId: UID, manifests: [{ manifestId: MANIFEST, total: 2, canvases: [{ canvasId: CANVAS, count: 2 }] }] });
  });

  it('400 without manifestIds, 400 for format=iiif', async () => {
    expect((await get({})).status).toBe(400);
    expect((await get({ manifestIds: MANIFEST, format: 'iiif' })).status).toBe(400);
  });
});

describe('auth and scope', () => {
  it('401 without a key or with a wrong one', async () => {
    t.as(null);
    expect((await get({ manifestIds: MANIFEST }, null)).status).toBe(401);
    expect((await get({ manifestIds: MANIFEST }, 'b'.repeat(64))).status).toBe(401);
  });

  it('a key without the sh_ prefix (imported anno key) is accepted; so is X-API-Key', async () => {
    expect((await get({ manifestIds: MANIFEST })).status).toBe(200);
    const res = await GET(
      new Request(`https://test.invalid/api/annotations?manifestIds=${encodeURIComponent(MANIFEST)}`, { headers: { 'x-api-key': ANNO_KEY } }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
  });

  it('only projects the key owner owns: another user sees nothing, an editor membership does not count', async () => {
    const other = await seedUser(t.repo, 'other');
    const key = await t.issueApiKey(other);
    expect((await get({ manifestIds: MANIFEST }, key)).body.annotations[0].items).toEqual([]);
    await t.repo.setMemberRole(t.project.id, other.id, 'editor');
    expect((await get({ manifestIds: MANIFEST }, key)).body.annotations[0].items).toEqual([]);
  });

  it('a project key (shp_) is refused', async () => {
    const pk = await t.issueProjectKey();
    expect((await get({ manifestIds: MANIFEST }, pk)).status).toBe(401);
  });
});

describe('writes are gone', () => {
  it('POST / PUT / DELETE answer 410 and point to /api/v1', async () => {
    for (const h of [POST, PUT, DELETE]) {
      const r = await callJson(h, { method: 'POST', apiKey: ANNO_KEY, body: {} });
      expect(r.status).toBe(410);
      expect(r.body.api).toBe('/api/v1');
      expect(r.body.error).toContain('/api/v1');
    }
    expect((await callJson(getById, { params: { id: 'x' }, apiKey: ANNO_KEY })).status).toBe(410);
    expect((await callJson(putById, { params: { id: 'x' }, apiKey: ANNO_KEY, body: {} })).status).toBe(410);
  });
});
