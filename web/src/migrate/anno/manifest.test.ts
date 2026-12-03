import { describe, expect, it } from 'vitest';

import { FIX_BASE, jpegHeader, makeFixture } from './fixture';
import { imageSizeFromBytes, infoSizes, infoUrlOf, manifestFacts } from './manifest';

const json = (path: string) => JSON.parse(String(makeFixture().site.get(path)!.body));

describe('manifestFacts', () => {
  it('v2: canvas ids, canvas sizes and Studio image URLs', () => {
    const f = manifestFacts('m1', json('/m1/manifest.json'));
    expect(f.ok).toBe(true);
    expect(f.label).toBe('Fixture v2 manifest');
    expect(f.canvases[1]).toMatchObject({ id: `${FIX_BASE}/m1/canvas/2`, index: 1, canvasWidth: 1000, canvasHeight: 1500, imageUrl: `${FIX_BASE}/iiif/m1-2/full/full/0/default.jpg` });
  });
  it('v3: label by language, max size', () => {
    const f = manifestFacts('m2', json('/m2/manifest.json'));
    expect(f.label).toBe('フィクスチャ v3');
    expect(f.canvases[0]).toMatchObject({ canvasWidth: 3000, canvasHeight: 2000, imageUrl: `${FIX_BASE}/iiif3/a/full/max/0/default.jpg` });
  });
  it('not a manifest → ok false', () => {
    expect(manifestFacts('x', { hello: 1 }).ok).toBe(false);
  });
});

describe('sizes', () => {
  it('info.json limits: maxWidth applies to both sides, maxArea too', () => {
    expect(infoSizes({ width: 3000, height: 2000, maxWidth: 1500 })).toEqual({ width: 3000, height: 2000, limitedWidth: 1500, limitedHeight: 1000 });
    expect(infoSizes({ width: 1000, height: 4000, maxWidth: 2000 })).toMatchObject({ limitedWidth: 500, limitedHeight: 2000 });
    expect(infoSizes({ width: 4000, height: 1000, maxArea: 1_000_000 })).toMatchObject({ limitedWidth: 2000, limitedHeight: 500 });
    expect(infoSizes({ width: 0 })).toBeNull();
  });
  it('info URL from a Studio image URL', () => {
    expect(infoUrlOf('https://x/iiif/a/full/full/0/default.jpg')).toBe('https://x/iiif/a/info.json');
    expect(infoUrlOf('https://x/a.jpg')).toBeNull();
  });
  it('JPEG and PNG header sizes', () => {
    expect(imageSizeFromBytes(jpegHeader(5000, 3544))).toEqual({ width: 5000, height: 3544 });
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(16, 640);
    new DataView(png.buffer).setUint32(20, 480);
    expect(imageSizeFromBytes(png)).toEqual({ width: 640, height: 480 });
    expect(imageSizeFromBytes(jpegHeader(10, 10).slice(0, 12))).toBeNull();
  });
});
