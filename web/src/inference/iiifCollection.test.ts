import { describe, expect, it } from 'vitest';

import { flattenIiifCollection, parseIiif, parseIiifCollection } from './iiif';
import v2 from './fixtures/collection-v2.json';
import v2sub from './fixtures/collection-v2-sub.json';
import v3 from './fixtures/collection-v3.json';
import v3inner from './fixtures/collection-v3-inner.json';

const web: Record<string, unknown> = {
  'https://x.org/iiif/sub/collection.json': v2sub,
  'https://y.org/iiif/inner/collection.json': v3inner,
};
const fetchJson = async (u: string) => {
  if (!(u in web)) throw new Error('404');
  return web[u];
};

describe('parseIiifCollection', () => {
  it('reads Presentation v2 manifests[] and collections[]', () => {
    const c = parseIiifCollection(v2)!;
    expect(c.label).toBe('Top collection');
    expect(c.manifests).toEqual([
      { url: 'https://x.org/iiif/a/manifest.json', label: 'Book A' },
      { url: 'https://x.org/iiif/b/manifest.json', label: 'Book B' },
    ]);
    expect(c.collections).toEqual([{ url: 'https://x.org/iiif/sub/collection.json', label: 'Sub' }]);
  });

  it('reads the legacy v2 members[]', () => {
    const c = parseIiifCollection(v2sub)!;
    expect(c.manifests.map((m) => m.label)).toEqual(['Book C', 'Book A again']);
    expect(c.collections).toHaveLength(1);
  });

  it('reads Presentation v3 items[] by type and ignores canvases', () => {
    const c = parseIiifCollection(v3)!;
    expect(c.label).toBe('コレクション');
    expect(c.manifests.map((m) => m.url)).toEqual([
      'https://y.org/iiif/m1/manifest.json',
      'https://y.org/iiif/m2/manifest.json',
    ]);
    expect(c.collections.map((m) => m.url)).toEqual(['https://y.org/iiif/inner/collection.json']);
  });

  it('is null for a manifest or garbage, and parseIiif still rejects a collection', () => {
    expect(parseIiifCollection({ '@type': 'sc:Manifest' })).toBeNull();
    expect(parseIiifCollection(null)).toBeNull();
    expect(parseIiif(v2)).toBeNull();
    expect(parseIiif(v3)).toBeNull();
  });
});

describe('flattenIiifCollection', () => {
  it('follows sub-collections, de-duplicates and cuts cycles (v2)', async () => {
    const r = (await flattenIiifCollection('https://x.org/iiif/top/collection.json', v2, fetchJson))!;
    expect(r.manifests.map((m) => m.url)).toEqual([
      'https://x.org/iiif/a/manifest.json',
      'https://x.org/iiif/b/manifest.json',
      'https://x.org/iiif/c/manifest.json',
    ]);
    expect(r.truncated).toBe(false);
  });

  it('flattens v3 in listing order', async () => {
    const r = (await flattenIiifCollection('https://y.org/iiif/collection.json', v3, fetchJson))!;
    expect(r.manifests.map((m) => m.label)).toEqual(['史料1', 'm2', 'm3', 'm4']);
  });

  it('respects the depth limit and reports truncation', async () => {
    const r = (await flattenIiifCollection('https://x.org/iiif/top/collection.json', v2, fetchJson, {
      maxDepth: 0,
      maxManifests: 100,
      maxCollections: 10,
    }))!;
    expect(r.manifests).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });

  it('respects the manifest count limit', async () => {
    const r = (await flattenIiifCollection('https://y.org/iiif/collection.json', v3, fetchJson, {
      maxDepth: 3,
      maxManifests: 3,
      maxCollections: 10,
    }))!;
    expect(r.manifests).toHaveLength(3);
    expect(r.truncated).toBe(true);
  });

  it('skips a sub-collection that cannot be read', async () => {
    const r = (await flattenIiifCollection('https://y.org/iiif/collection.json', v3, async () => {
      throw new Error('down');
    }))!;
    expect(r.manifests).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });

  it('is null for a non-collection', async () => {
    expect(await flattenIiifCollection('u', { '@type': 'sc:Manifest' }, fetchJson)).toBeNull();
  });
});
