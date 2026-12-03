import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FIX_BASE, M1, M2, M_DEAD, UID_A, UID_B, UID_C, UID_D, makeFixture } from './fixture';
import type { ManifestFacts } from './manifest';
import { fixtureFetch, interestFromDump, prefetch, urlsFromList } from './prefetch';
import { buildPlan, candidateManifests, derivedId, importCanvasId, type Plan, type TransformInput } from './transform';

let dir: string;
let manifests: Map<string, ManifestFacts>;
const fx = makeFixture();
const c1 = `${FIX_BASE}/m1/canvas/1`;
const c2 = `${FIX_BASE}/m1/canvas/2`;
const c3 = `${FIX_BASE}/m2/canvas/a`;
/** The id the import gives `canvas` of `manifest` in `uid`'s personal project. */
const cid = (uid: string, manifest: string, canvas: string) =>
  importCanvasId(derivedId('source', derivedId('project', uid), manifest), canvas);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anno-prefetch-'));
  const interest = interestFromDump(fx.dump.annotationPages, fx.dump.annotations);
  manifests = await prefetch([...interest.keys()], { cacheDir: dir, fetch: fixtureFetch(fx.site, FIX_BASE), canvasesOfInterest: interest, pauseMs: 0 });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const input = (over: Partial<TransformInput> = {}): TransformInput => ({
  dump: fx.dump,
  batch: 'b1',
  now: '2026-11-16T00:00:00.000Z',
  studioUsers: [{ id: 'studio-bob', email: 'bob@fixture.invalid', googleSub: 'google-123', createdAt: '2026-01-01T00:00:00.000Z' }],
  manifests,
  existingCanvases: new Map(),
  ...over,
});
const noteOf = (p: Plan, ref: string) => p.notes.find((n) => n.source_ref === ref)!;
const alice = fx.dump.annotationPages[0].data.items!;

describe('prefetch', () => {
  it('sizes: probe beats info.json; info limits when the image cannot be read; dead manifest', () => {
    const m1 = manifests.get(M1)!;
    expect(m1.canvases[0]).toMatchObject({ canvasWidth: 1000, infoWidth: 4000, servedWidth: 2000, servedHeight: 3000, sizeFrom: 'probe' });
    expect(manifests.get(M2)!.canvases[0]).toMatchObject({ infoWidth: 3000, servedWidth: 1500, servedHeight: 1000, sizeFrom: 'info' });
    expect(manifests.get(M_DEAD)).toMatchObject({ ok: false, error: 'HTTP 404' });
  });
  it('is resumable: a second run reads the cache and makes no requests', async () => {
    let calls = 0;
    const f = fixtureFetch(fx.site, FIX_BASE);
    await prefetch([M1, M2], { cacheDir: dir, fetch: (u, i) => { calls++; return f(u, i); }, pauseMs: 0 });
    expect(calls).toBe(0);
  });
  it('list files: URLs, comments, TSV columns', () => {
    expect(urlsFromList(`# x\nhttps://a/m.json\n\nuid\thttps://b/m.json\t3\nhttps://a/m.json\n`)).toEqual(['https://a/m.json', 'https://b/m.json']);
  });
});

describe('buildPlan', () => {
  it('canvas ids are per source: UUID-shaped and stable', () => {
    expect(cid(UID_A, M1, c1)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(cid(UID_A, M1, c1)).toBe(cid(UID_A, M1, c1));
    expect(cid(UID_A, M1, c1)).not.toBe(cid(UID_B, M1, c1));
  });

  it('users: create, reuse by lower-cased email, skip no-auth; flags example addresses', () => {
    const p = buildPlan(input());
    const by = Object.fromEntries(p.report.users.map((u) => [u.uid, u]));
    expect(by[UID_A]).toMatchObject({ action: 'create', userId: derivedId('user', UID_A), notes: 14, manifests: 3 });
    expect(by[UID_B]).toMatchObject({ action: 'reuse-email', userId: 'studio-bob', notes: 2 });
    expect(by[UID_D]).toMatchObject({ action: 'create', notes: 0, flags: ['example-address'] });
    expect(p.report.skippedUsers).toEqual([{ uid: UID_C, reason: 'no auth record', items: 1 }]);
    expect(p.users.map((u) => u.google_sub).sort()).toEqual([`firebase:${UID_A}`, `firebase:${UID_D}`]);
    expect(p.users.find((u) => u.google_sub === `firebase:${UID_A}`)!.email).toBe('alice@fixture.invalid');
  });

  it('reuses a user already created as firebase:<uid> and an existing personal project', () => {
    const p = buildPlan(input({
      studioUsers: [{ id: 'u-a', email: 'other@x.invalid', googleSub: `firebase:${UID_A}`, createdAt: '2026-01-01' }],
      personalProjects: new Map([['u-a', 'pp-a']]),
    }));
    expect(p.report.users.find((u) => u.uid === UID_A)).toMatchObject({ action: 'reuse-firebase', userId: 'u-a' });
    expect(p.projects.find((x) => x.owner_id === 'u-a')).toBeUndefined();
    expect(p.notes.filter((n) => n.project_id === 'pp-a')).toHaveLength(14);
    expect(p.report.vocab.notAppliedReusedProject).toBe(1);
  });

  it('one private personal project per user with personal_of, members, note-level fields from the vocabulary', () => {
    const p = buildPlan(input());
    expect(p.projects).toHaveLength(3);
    for (const pr of p.projects) expect(pr).toMatchObject({ visibility: 'private', personal_of: pr.owner_id });
    expect(p.members).toHaveLength(3);
    const a = p.projects.find((x) => x.owner_id === derivedId('user', UID_A))!;
    expect(JSON.parse(String(a.fields)).note.map((f: { label: string }) => f.label)).toEqual(['種別', '筆者', '年代']);
    expect(JSON.parse(String(a.fields)).note[0]).toEqual({ label: '種別', name: null, type: 'text', options: [], default: null, required: false, hint: null });
    expect(JSON.parse(String(p.projects.find((x) => x.owner_id === derivedId('user', UID_D))!.fields)).note).toHaveLength(2);
    expect(p.projects.find((x) => x.owner_id === 'studio-bob')!.fields).toBeNull();
  });

  it('sources and canvases keep anno URLs verbatim; only annotated canvases', () => {
    const p = buildPlan(input());
    expect(p.sources.map((s) => s.source_url).sort()).toEqual([M_DEAD, M1, M1, M2].sort());
    expect(p.sources.every((s) => s.source_type === 'iiif' && s.imported_from === 'anno-import:b1')).toBe(true);
    expect(p.canvases).toHaveLength(6);
    expect(new Set(p.canvases.map((c) => c.iiif_canvas_id))).toEqual(new Set([c1, c2, c3, `${FIX_BASE}/dead/canvas/x`]));
    const ac1 = p.canvases.find((c) => c.id === cid(UID_A, M1, c1))!;
    expect(ac1).toMatchObject({ width: 2000, height: 3000, iiif_width: 4000, iiif_height: 6000, label: 'p1', sort_order: 0, image_url: `${FIX_BASE}/iiif/m1-1/full/full/0/default.jpg` });
  });

  it('converts canvas coordinates to image pixels (canvas ≠ image size)', () => {
    const p = buildPlan(input());
    // ×2: canvas 1000×1500, served 2000×3000.
    expect(noteOf(p, alice[0].id!)).toMatchObject({ shape: 'rect', x1: 200, y1: 400, x2: 300, y2: 520, points: null, body_format: 'html', tags: '["OCR"]' });
    expect(noteOf(p, alice[1].id!)).toMatchObject({ x1: 20, y1: 40, x2: 80, y2: 120, body_format: 'plain' });
    expect(JSON.parse(String(noteOf(p, alice[2].id!).points))).toEqual([[440, 600], [400, 840], [600, 880], [640, 640]]);
    expect(noteOf(p, alice[2].id!).metadata).toBe('[{"label":"種別","value":"朱書"}]');
    expect(noteOf(p, alice[3].id!)).toMatchObject({ shape: 'polygon', tags: '["地名","京"]' });
    expect(JSON.parse(String(noteOf(p, alice[3].id!).points))).toHaveLength(7);
    // ×0.5: canvas 3000×2000, image unreadable, info.json maxWidth 1500 → 1500×1000.
    const v3 = p.notes.find((n) => n.body === 'v3 plain')!;
    expect(v3).toMatchObject({ x1: 150, y1: 200, x2: 450, y2: 300 });
    expect(p.canvases.find((c) => c.id === v3.canvas_id)).toMatchObject({ width: 1500, height: 1000, iiif_width: 3000 });
  });

  it('flags curves and multi-path SVGs; drops items without geometry', () => {
    const p = buildPlan(input());
    expect(p.report.geometry).toMatchObject({ curve: 1, multiPath: 1, noGeometry: 1, invalid: 0 });
    expect(JSON.parse(String(noteOf(p, alice[4].id!).points))).toEqual([[1200, 1200], [1400, 1400], [1200, 1400]]);
    expect(noteOf(p, alice[5].id!)).toMatchObject({ x1: 1500, y1: 300, x2: 1800, y2: 600 });
  });

  it('keeps original timestamps, creator, provenance and batch on notes', () => {
    const n = noteOf(buildPlan(input()), alice[0].id!);
    expect(n).toMatchObject({ provenance: 'imported', import_batch: 'b1', created_at: '2025-03-01T00:00:00.000Z', updated_at: '2025-03-02T00:00:00.000Z', created_by: derivedId('user', UID_A), id: derivedId('note', alice[0].id!) });
  });

  it('dead manifest: canvas from the stored canvasId, no image, sized by its annotations, reported', () => {
    const p = buildPlan(input());
    const dead = p.canvases.find((c) => c.iiif_canvas_id === `${FIX_BASE}/dead/canvas/x`)!;
    expect(dead).toMatchObject({ image_url: '', width: 120, height: 140, iiif_width: null });
    expect(p.report.deadManifests).toEqual([{ url: M_DEAD, error: 'HTTP 404', canvases: 1, notes: 1 }]);
  });

  it('old annotations: same id / same content / edited later are dropped, old-only included and reported', () => {
    const p = buildPlan(input());
    expect(p.report.old).toEqual({ total: 6, sameId: 1, sameContent: 2, editedLater: 1, oldOnly: 2, included: 2 });
    expect(p.notes.find((n) => n.source_ref === 'oldonly1')).toMatchObject({ x1: 1600, y1: 1600 });
    expect(buildPlan(input({ options: { oldOnly: 'skip' } })).notes.find((n) => n.source_ref === 'oldonly1')).toBeUndefined();
  });

  it('two users on one canvas: each gets their own canvas in their own source', () => {
    const p = buildPlan(input());
    const bob = p.notes.find((n) => n.body === 'bob on the same canvas')!;
    expect(bob.canvas_id).toBe(cid(UID_B, M1, c1));
    expect(bob.canvas_id).not.toBe(cid(UID_A, M1, c1));
    expect(p.canvases.filter((c) => c.iiif_canvas_id === c1)).toHaveLength(2);
    // A Studio canvas of the same IIIF id in someone else's source does not matter.
    const e = buildPlan(input({ existingCanvases: new Map([[`some-other-source\n${c3}`, { id: 'theirs', width: 1, height: 1 }]]) }));
    expect(e.canvases.some((c) => c.id === 'theirs')).toBe(false);
    expect(e.canvases.some((c) => c.id === cid(UID_A, M2, c3))).toBe(true);
  });

  it('a canvas already in the same source: reused with its id, notes scaled to its stored size', () => {
    const sourceA = derivedId('source', derivedId('project', UID_A), M1);
    const p = buildPlan(input({
      existingSources: new Map([[`${derivedId('project', UID_A)}\n${M1}`, sourceA]]),
      existingCanvases: new Map([[`${sourceA}\n${c1}`, { id: 'opened-before', width: 500, height: 750 }]]),
    }));
    expect(noteOf(p, alice[0].id!)).toMatchObject({ canvas_id: 'opened-before', x1: 50, y1: 100, x2: 75, y2: 130 }); // ×0.5
    expect(p.canvases.filter((c) => c.id === 'opened-before')).toHaveLength(1);
    expect(p.canvases.some((c) => c.id === cid(UID_A, M1, c1))).toBe(false);
  });

  it('api keys: legacy rows, expired skipped, hash owned by another user refused', () => {
    const p = buildPlan(input());
    expect(p.apiKeys.map((k) => [k.userId, k.hash, k.label])).toEqual([[derivedId('user', UID_A), 'a'.repeat(64), 'kojima (anno)'], [derivedId('user', UID_D), 'd'.repeat(64), 'script (anno)']]);
    expect(p.report.apiKeys).toMatchObject({ planned: 2, expired: 1 });
    expect(buildPlan(input({ existingKeyHashes: new Map([['a'.repeat(64), 'x']]) })).report.apiKeys.conflicts).toBe(1);
  });

  it('is deterministic (same ids on a re-run)', () => {
    expect(JSON.stringify(buildPlan(input()))).toBe(JSON.stringify(buildPlan(input())));
  });

  it('delta: only canvases with shards updated after since, the whole canvas, no keys/old items', () => {
    const p = buildPlan(input({ batch: 'd1', options: { since: '2026-01-01T00:00:00.000Z' } }));
    expect(p.notes).toHaveLength(5); // c2: shard 1 changed → both shards of the canvas
    expect(new Set(p.notes.map((n) => n.canvas_id))).toEqual(new Set([cid(UID_A, M1, c2)]));
    expect(p.scopeCanvasIds).toEqual([cid(UID_A, M1, c2)]);
    expect(p.apiKeys).toHaveLength(0);
    expect(p.presentBases).toHaveLength(6);
  });

  it('candidate manifests cover pages and old items', () => {
    expect(candidateManifests(fx.dump)).toEqual(expect.arrayContaining([M1, M2]));
  });
});
