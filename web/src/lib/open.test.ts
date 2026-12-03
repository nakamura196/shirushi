/**
 * Open by URL: personal project -> source -> canvas, and collection -> project -> sources.
 * Uses the real schema (storage test harness) and a fake fetch; nothing touches the network.
 */

import { describe, expect, it } from 'vitest';

import v2 from '@/inference/fixtures/collection-v2.json';
import v2sub from '@/inference/fixtures/collection-v2-sub.json';
import { createTestRepo, seedUser } from '@/storage/testing/harness';
import type { CanvasInput } from '@/storage/types';
import { openCollection, openManifest, syncCollectionSources } from './open';

const MANIFEST = 'https://x.org/iiif/a/manifest.json';
const web: Record<string, unknown> = {
  [MANIFEST]: { '@type': 'sc:Manifest', label: 'Book A', sequences: [] },
  'https://x.org/iiif/top/collection.json': v2,
  'https://x.org/iiif/sub/collection.json': v2sub,
  'https://x.org/iiif/notcoll.json': { '@type': 'sc:Manifest', label: 'm' },
};
const fetchJson = async (u: string) => {
  if (!(u in web)) throw new Error('unreachable');
  return web[u];
};

const canvas = (sourceId: string, n: number): CanvasInput => ({
  id: `c${n}`,
  sourceId,
  label: String(n),
  sortOrder: n,
  imageUrl: `https://x.org/img/${n}.jpg`,
  thumbUrl: null,
  thumbData: null,
  iiifCanvasId: `https://x.org/canvas/${n}`,
  width: 100,
  height: 200,
  iiifWidth: null,
  iiifHeight: null,
  sha256: null,
});

describe('openManifest', () => {
  it('creates the personal project and an empty source on first use', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const r = await openManifest(repo, u, { manifest: MANIFEST }, fetchJson);
    expect(r).toMatchObject({ canvasId: null, needsCanvases: true, canvasFound: true });
    expect(r.source.title).toBe('Book A');
    const p = await repo.findProject(r.project.id);
    expect(p).toMatchObject({ personalOf: u.id, visibility: 'private' });
    expect((await repo.listSources(p!.id))[0]).toMatchObject({ sourceType: 'iiif', sourceUrl: MANIFEST });
  });

  it('is de-duplicated by manifest URL and does not fetch again for a known source', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const first = await openManifest(repo, u, { manifest: MANIFEST }, fetchJson);
    const again = await openManifest(repo, u, { manifest: MANIFEST }, async () => {
      throw new Error('must not fetch');
    });
    expect(again.source.id).toBe(first.source.id);
    expect(again.project.id).toBe(first.project.id);
    expect((await repo.listSources(first.project.id)).length).toBe(1);
  });

  it('returns the requested canvas by IIIF id, else the first, flagging a miss', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const first = await openManifest(repo, u, { manifest: MANIFEST }, fetchJson);
    for (const n of [1, 2, 3]) await repo.upsertCanvas(first.project.id, canvas(first.source.id, n), u.id);

    const hit = await openManifest(repo, u, { manifest: MANIFEST, canvas: 'https://x.org/canvas/2' }, fetchJson);
    expect(hit).toMatchObject({ canvasId: 'c2', canvasFound: true, needsCanvases: false });
    const none = await openManifest(repo, u, { manifest: MANIFEST }, fetchJson);
    expect(none.canvasId).toBe('c1');
    const miss = await openManifest(repo, u, { manifest: MANIFEST, canvas: 'https://x.org/canvas/99' }, fetchJson);
    expect(miss).toMatchObject({ canvasId: 'c1', canvasFound: false });
  });

  it('keeps users apart and rejects non-http URLs; an unreachable manifest writes nothing', async () => {
    const { repo } = createTestRepo();
    const a = await seedUser(repo, 'a');
    const b = await seedUser(repo, 'b');
    const ra = await openManifest(repo, a, { manifest: MANIFEST }, fetchJson);
    const rb = await openManifest(repo, b, { manifest: MANIFEST }, fetchJson);
    expect(ra.project.id).not.toBe(rb.project.id);
    await expect(openManifest(repo, a, { manifest: 'javascript:alert(1)' }, fetchJson)).rejects.toThrow();
    await expect(openManifest(repo, a, { manifest: 'https://x.org/dead.json' }, fetchJson)).rejects.toThrow();
    expect((await repo.listSources(ra.project.id)).length).toBe(1);
  });
});

describe('openCollection', () => {
  const url = 'https://x.org/iiif/top/collection.json';

  it('creates a private project titled by the collection with one empty source per manifest', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const r = await openCollection(repo, u, { collection: url }, fetchJson);
    expect(r).toMatchObject({ project: { title: 'Top collection' }, sources: 3, created: 3, truncated: false });
    const p = await repo.findProject(r.project.id);
    expect(p).toMatchObject({ collectionUrl: url, visibility: 'private', personalOf: null });
    const sources = await repo.listSources(p!.id);
    expect(sources.map((s) => s.title)).toEqual(['Book A', 'Book B', 'Book C']);
    // lazy: no canvases are written up front
    expect(sources.every((s) => s.nCanvases === 0)).toBe(true);
  });

  it('is idempotent: same project, nothing created the second time', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const r1 = await openCollection(repo, u, { collection: url }, fetchJson);
    const r2 = await openCollection(repo, u, { collection: url }, fetchJson);
    expect(r2.project.id).toBe(r1.project.id);
    expect(r2).toMatchObject({ sources: 3, created: 0 });
    expect((await repo.listSources(r1.project.id)).length).toBe(3);
  });

  it('adds only what is new when the collection grows', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const p = await repo.createProject(u.id, 'mine', '');
    await repo.ensureSourcesByUrl(p.id, [{ url: MANIFEST, title: 'Book A' }]);
    const r = await syncCollectionSources(repo, p.id, url, fetchJson);
    expect(r).toMatchObject({ sources: 3, created: 2 });
  });

  it('refuses a URL that is not a collection without creating a project', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    await expect(openCollection(repo, u, { collection: 'https://x.org/iiif/notcoll.json' }, fetchJson)).rejects.toThrow();
    expect(await repo.listProjectsForUser(u.id)).toEqual([]);
  });
});
