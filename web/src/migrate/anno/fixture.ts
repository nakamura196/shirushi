/**
 * Synthetic anno dump + IIIF site for tests and the local rehearsal. No real data.
 *
 * Mirrors the shapes M0 found (docs/design/anno-merge.md §6): annotationPages shards, a canvas split
 * over 2 shards, axis rectangles (SVG and xywh-only), rotated 4-point and free N-point polygons, a
 * curved path, a multi-path SVG, HTML bodies, tags, metadata, the frozen `annotations` copy (same id,
 * same content under a new id, edited later, old-only), api_keys (one expired), vocabularies (new and
 * legacy form), a uid without an Auth record, two users on the same canvas.
 *
 * The site has a v2 manifest whose image server shrinks `full/full` without saying so in info.json
 * (canvas 1000×1500, info 4000×6000, served 2000×3000 → ×2), a v3 manifest with info.json maxWidth
 * and no probe-able image (canvas 3000×2000 → 1500×1000 → ×0.5), and a dead manifest (404).
 */

import { createHash } from 'node:crypto';

import type { AnnoApiKey, AnnoItem, AnnoPage, AnnoVocabularyDoc, AuthUser, Dump, DumpDoc } from './dump';

export const FIX_BASE = 'http://fixture.invalid';
export const M1 = `${FIX_BASE}/m1/manifest.json`;
export const M2 = `${FIX_BASE}/m2/manifest.json`;
export const M_DEAD = `${FIX_BASE}/dead/manifest.json`;
export const UID_A = 'uidAlice0000000000000000001';
export const UID_B = 'uidBob00000000000000000002';
export const UID_C = 'uidNoAuth000000000000000003';
export const UID_D = 'uidDora0000000000000000004';

const ts = (iso: string) => ({ __type: 'timestamp', value: iso, seconds: Math.floor(Date.parse(iso) / 1000), nanos: 0 });
const svgPoly = (pts: number[][]) => `<svg xmlns="http://www.w3.org/2000/svg"><polygon points="${pts.map((p) => p.join(',')).join(' ')}"></polygon></svg>`;
const svgPath = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"></path></svg>`;

function item(id: string, canvas: string, sel: { xywh?: number[]; svg?: string }, body: string, extra: Partial<AnnoItem> = {}): AnnoItem {
  const selector: { type: string; value: string }[] = [];
  if (sel.xywh) selector.push({ type: 'FragmentSelector', value: `xywh=${sel.xywh.join(',')}` });
  if (sel.svg) selector.push({ type: 'SvgSelector', value: sel.svg });
  return {
    id,
    type: 'Annotation',
    motivation: 'commenting',
    body: { type: 'TextualBody', value: body },
    target: { source: canvas, selector },
    created: ts('2025-03-01T00:00:00.000Z'),
    modified: ts('2025-03-02T00:00:00.000Z'),
    ...extra,
  };
}

/** anno's shard base: sha256(userId \n manifestId \n canvasId). */
const base = (uid: string, m: string, c: string) => createHash('sha256').update(`${uid}\n${m}\n${c}`).digest('hex');

function page(uid: string, m: string, c: string, shard: number, items: AnnoItem[], updated = '2025-03-02T00:00:00.000Z'): DumpDoc<AnnoPage> {
  const b = base(uid, m, c);
  const id = `${b}_${shard}`;
  items.forEach((it, k) => { if (!it.id) it.id = `${id}:${k}`; });
  return {
    id,
    path: `annotationPages/${id}`,
    createTime: '2025-03-01T00:00:00.000Z',
    updateTime: updated,
    data: { userId: uid, manifestId: m, canvasId: c, base: b, shard, items, created: ts('2025-03-01T00:00:00.000Z'), modified: ts(updated) },
  };
}

export interface Fixture {
  dump: Dump;
  /** path (under FIX_BASE) → response. Missing paths are 404. */
  site: Map<string, { type: string; body: Uint8Array | string }>;
}

/** Minimal JPEG: SOI, APP0, SOF0 with the size, EOI. Enough for header probing. */
export function jpegHeader(width: number, height: number): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]);
}

export function makeFixture(): Fixture {
  const c1 = `${FIX_BASE}/m1/canvas/1`;
  const c2 = `${FIX_BASE}/m1/canvas/2`;
  const c3 = `${FIX_BASE}/m2/canvas/a`;
  const cd = `${FIX_BASE}/dead/canvas/x`;

  // Alice: every geometry kind on c1, a canvas split over 2 shards (c2), plain text on m2, a dead manifest.
  const aliceC1 = [
    item('', c1, { xywh: [100, 200, 50, 60], svg: svgPoly([[100, 200], [100, 260], [150, 260], [150, 200]]) }, '<p>矩形<b>太字</b></p>', { tags: ['OCR'] }),
    item('', c1, { xywh: [10, 20, 30, 40] }, 'xywh only'),
    item('', c1, { xywh: [200, 300, 120, 140], svg: svgPoly([[220, 300], [200, 420], [300, 440], [320, 320]]) }, '<p>回転</p>', { metadata: [{ label: '種別', value: '朱書' }, { label: '', value: 'x' }] }),
    item('', c1, { xywh: [400, 400, 100, 100], svg: svgPath('M400 400 L450 410 L500 450 L490 500 L440 495 L405 470 L398 430 Z') }, '<p>自由な多角形</p>', { tags: ['地名', '地名', ' 京 '] }),
    item('', c1, { xywh: [600, 600, 100, 100], svg: svgPath('M600 600 C650 600 700 650 700 700 L600 700 Z') }, 'curve'),
    item('', c1, { xywh: [700, 100, 200, 200], svg: `<svg><path d="M700 100 L720 100 L720 120 L700 130 Z"></path><path d="M750 150 L900 150 L890 300 L760 290 Z"></path></svg>` }, 'two paths'),
    item('', c1, {}, 'no geometry'),
  ];
  const aliceC2a = Array.from({ length: 3 }, (_, k) => item('', c2, { xywh: [10 * k, 10, 5, 5] }, `<span>s0-${k}</span>`));
  const aliceC2b = Array.from({ length: 2 }, (_, k) => item('', c2, { xywh: [10 * k, 50, 5, 5] }, `s1-${k}`));
  const aliceM2 = [item('', c3, { xywh: [300, 400, 600, 200] }, 'v3 plain')];
  const aliceDead = [item('', cd, { xywh: [50, 60, 70, 80] }, 'on a dead manifest')];
  const bobC1 = [item('', c1, { xywh: [5, 5, 10, 10] }, 'bob on the same canvas')];
  const noAuth = [item('', c3, { xywh: [1, 1, 2, 2] }, 'test data')];

  const annotationPages = [
    page(UID_A, M1, c1, 0, aliceC1),
    page(UID_A, M1, c2, 0, aliceC2a),
    page(UID_A, M1, c2, 1, aliceC2b, '2026-11-10T00:00:00.000Z'),
    page(UID_A, M2, c3, 0, aliceM2),
    page(UID_A, M_DEAD, cd, 0, aliceDead),
    page(UID_B, M1, c1, 0, bobC1),
    page(UID_C, M2, c3, 0, noAuth),
  ];

  // Old collection: copies of current items (mostly under other ids), one edited later, two old-only.
  const old = (id: string, uid: string, m: string, c: string, src: AnnoItem): DumpDoc<AnnoItem> => ({
    id,
    path: `annotations/${id}`,
    createTime: '2024-12-01T00:00:00.000Z',
    updateTime: '2025-01-01T00:00:00.000Z',
    data: { ...src, id, userId: uid, manifestId: m, canvasId: c },
  });
  const annotations = [
    old('oldsame1', UID_A, M1, c1, aliceC1[0]),
    old('oldsame2', UID_A, M1, c1, aliceC1[1]),
    { ...old('x', UID_A, M1, c2, aliceC2a[0]), id: 'oldsameid', data: { ...aliceC2a[0], userId: UID_A, manifestId: M1, canvasId: c2 } },
    old('oldedited', UID_A, M1, c1, { ...aliceC1[2], body: { type: 'TextualBody', value: '<p>古い本文</p>' } }),
    old('oldonly1', UID_A, M1, c1, item('', c1, { xywh: [800, 800, 40, 40] }, '<p>old only</p>')),
    old('oldonly2', UID_B, M1, c2, item('', c2, { xywh: [80, 80, 10, 10] }, 'bob old only')),
  ];

  const apiKeys: DumpDoc<AnnoApiKey>[] = [
    { id: 'keyA', path: 'api_keys/keyA', createTime: '2025-04-01T00:00:00.000Z', updateTime: null, data: { userId: UID_A, name: 'kojima', keyHash: 'a'.repeat(64), createdAt: ts('2025-04-01T00:00:00.000Z') } },
    { id: 'keyD', path: 'api_keys/keyD', createTime: '2025-04-01T00:00:00.000Z', updateTime: null, data: { userId: UID_D, name: 'script', keyHash: 'd'.repeat(64), createdAt: ts('2025-04-01T00:00:00.000Z') } },
    { id: 'keyOld', path: 'api_keys/keyOld', createTime: '2024-01-01T00:00:00.000Z', updateTime: null, data: { userId: UID_D, name: 'old', keyHash: 'e'.repeat(64), createdAt: ts('2024-01-01T00:00:00.000Z'), expiresAt: ts('2024-06-01T00:00:00.000Z') } },
  ];
  const vocabularies: DumpDoc<AnnoVocabularyDoc>[] = [
    { id: UID_A, path: `metadata_vocabularies/${UID_A}`, createTime: null, updateTime: null, data: { vocabularies: [{ id: 'v1', name: 'pj-a', properties: ['種別', '筆者', ' 種別 '] }, { id: 'v2', name: 'pj-b', properties: ['年代'] }] } },
    { id: UID_D, path: `metadata_vocabularies/${UID_D}`, createTime: null, updateTime: null, data: { fields: ['地名', '読み'] } },
  ];
  const authUsers: AuthUser[] = [
    { uid: UID_A, email: 'Alice@Fixture.invalid', providers: ['google.com'], created: '2025-01-01T00:00:00.000Z', lastSignIn: '2026-11-01T00:00:00.000Z' },
    { uid: UID_B, email: 'bob@fixture.invalid', providers: ['password'], created: '2025-02-01T00:00:00.000Z' },
    { uid: UID_D, email: 'dora@example.org', providers: ['password'], created: '2025-02-01T00:00:00.000Z' },
  ];

  const enc = (o: unknown) => JSON.stringify(o);
  const site = new Map<string, { type: string; body: Uint8Array | string }>();
  // v2 manifest, image server shrinks full/full: canvas 1000×1500, native 4000×6000, served 2000×3000.
  site.set('/m1/manifest.json', {
    type: 'application/json',
    body: enc({
      '@context': 'http://iiif.io/api/presentation/2/context.json', '@type': 'sc:Manifest', '@id': M1, label: 'Fixture v2 manifest',
      sequences: [{ canvases: [1, 2].map((n) => ({
        '@id': `${FIX_BASE}/m1/canvas/${n}`, '@type': 'sc:Canvas', label: `p${n}`, width: 1000, height: 1500,
        images: [{ resource: { '@id': `${FIX_BASE}/iiif/m1-${n}/full/full/0/default.jpg`, service: { '@context': 'http://iiif.io/api/image/2/context.json', '@id': `${FIX_BASE}/iiif/m1-${n}` } } }],
      })) }],
    }),
  });
  for (const n of [1, 2]) {
    site.set(`/iiif/m1-${n}/info.json`, { type: 'application/json', body: enc({ '@context': 'http://iiif.io/api/image/2/context.json', '@id': `${FIX_BASE}/iiif/m1-${n}`, width: 4000, height: 6000 }) });
    site.set(`/iiif/m1-${n}/full/full/0/default.jpg`, { type: 'image/jpeg', body: jpegHeader(2000, 3000) });
  }
  // v3 manifest, info.json has maxWidth, the image itself is not reachable (probe fails).
  site.set('/m2/manifest.json', {
    type: 'application/json',
    body: enc({
      '@context': 'http://iiif.io/api/presentation/3/context.json', id: M2, type: 'Manifest', label: { ja: ['フィクスチャ v3'] },
      items: [{ id: c3, type: 'Canvas', label: { none: ['a'] }, width: 3000, height: 2000, items: [{ type: 'AnnotationPage', items: [{ type: 'Annotation', motivation: 'painting', body: { id: `${FIX_BASE}/iiif3/a/full/max/0/default.jpg`, type: 'Image', service: [{ id: `${FIX_BASE}/iiif3/a`, type: 'ImageService3' }] } }] }] }],
    }),
  });
  site.set('/iiif3/a/info.json', { type: 'application/json', body: enc({ '@context': 'http://iiif.io/api/image/3/context.json', id: `${FIX_BASE}/iiif3/a`, type: 'ImageService3', width: 3000, height: 2000, maxWidth: 1500 }) });

  return { dump: { annotationPages, annotations, apiKeys, vocabularies, authUsers }, site };
}

/** Lines of the dump files, in the m1-snapshot.cjs layout. */
export function fixtureFiles(f: Fixture): Record<string, string> {
  const l = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n';
  return {
    'annotationPages.jsonl': l(f.dump.annotationPages),
    'annotations.jsonl': l(f.dump.annotations),
    'api_keys.jsonl': l(f.dump.apiKeys),
    'metadata_vocabularies.jsonl': l(f.dump.vocabularies),
    'system.jsonl': l([{ id: 'maintenance', path: 'system/maintenance', createTime: null, updateTime: null, data: { enabled: false } }]),
    'auth-users.jsonl': l(f.dump.authUsers),
    'manifest.json': JSON.stringify({ project: 'fixture', files: {}, runs: [{ startedAt: '2026-11-16T00:00:00.000Z', finishedAt: '2026-11-16T00:01:00.000Z', fixture: true }] }, null, 2) + '\n',
  };
}
