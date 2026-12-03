/**
 * Manifest facts the transform needs, as cached by the prefetch. Pure parsing only.
 *
 * Studio's `canvases.width/height` is the size of the image `full/full` actually serves (the browser
 * measures it on import). That is not always the info.json size: clioimg.hi.u-tokyo.ac.jp advertises
 * 6592 px with no maxWidth and serves 5000 px (checked 2026-11-15). So the prefetch reads the
 * served image's header (`imageSizeFromBytes`) and the transform prefers that.
 */

import { parseIiif } from '@/inference/iiif';

export interface CanvasFacts {
  /** IIIF canvas id exactly as in the manifest. */
  id: string;
  index: number;
  label: string;
  /** Canvas coordinate space (anno's coordinates). Null when the manifest lacks it. */
  canvasWidth: number | null;
  canvasHeight: number | null;
  imageUrl: string;
  thumbUrl: string;
  /** info.json width/height (Studio's iiif_width/height). */
  infoWidth?: number | null;
  infoHeight?: number | null;
  /** Size of the image `imageUrl` serves (Studio's width/height). */
  servedWidth?: number | null;
  servedHeight?: number | null;
  /** How servedWidth was found: probe (image header) | info (info.json, limits applied) | canvas. */
  sizeFrom?: 'probe' | 'info' | 'canvas';
}

export interface ManifestFacts {
  url: string;
  ok: boolean;
  /** Why it failed (HTTP status, parse error). */
  error?: string;
  label: string;
  canvases: CanvasFacts[];
}

type J = Record<string, unknown>;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const pos = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Canvas list of a v2/v3 manifest with canvas sizes; image URLs come from Studio's own parser. */
export function manifestFacts(url: string, json: unknown): ManifestFacts {
  const doc = parseIiif(json);
  if (!doc) return { url, ok: false, error: 'not a IIIF manifest Studio can read', label: '', canvases: [] };
  const o = (json ?? {}) as J;
  const raw: J[] = Array.isArray(o.items)
    ? (o.items as J[])
    : (arr((arr(o.sequences)[0] as J | undefined)?.canvases) as J[]);
  const sizes = new Map<string, { w: number | null; h: number | null; i: number }>();
  raw.forEach((c, i) => {
    const id = String(c.id ?? c['@id'] ?? '');
    if (id && !sizes.has(id)) sizes.set(id, { w: pos(c.width), h: pos(c.height), i });
  });
  return {
    url,
    ok: true,
    label: doc.label,
    canvases: doc.pages.map((p, k) => {
      const s = sizes.get(p.id);
      return {
        id: p.id,
        index: s?.i ?? k,
        label: p.label,
        canvasWidth: s?.w ?? null,
        canvasHeight: s?.h ?? null,
        imageUrl: p.imageUrl,
        thumbUrl: p.thumbUrl,
      };
    }),
  };
}

/** info.json size and the size `full/full` (or `max`) should return given maxWidth/maxHeight/maxArea. */
export function infoSizes(info: unknown): { width: number; height: number; limitedWidth: number; limitedHeight: number } | null {
  if (!info || typeof info !== 'object') return null;
  const o = info as J;
  const w = pos(o.width);
  const h = pos(o.height);
  if (!w || !h) return null;
  let s = 1;
  const mw = pos(o.maxWidth);
  // Image API: maxHeight defaults to maxWidth when only maxWidth is given.
  const mh = pos(o.maxHeight) ?? mw;
  const ma = pos(o.maxArea);
  if (mw) s = Math.min(s, mw / w);
  if (mh) s = Math.min(s, mh / h);
  if (ma) s = Math.min(s, Math.sqrt(ma / (w * h)));
  return { width: w, height: h, limitedWidth: Math.round(w * s), limitedHeight: Math.round(h * s) };
}

/** info.json URL for a Studio image URL of the form `<service>/full/(full|max)/0/default.<ext>`. */
export function infoUrlOf(imageUrl: string): string | null {
  const m = /^(.*)\/full\/(?:max|full)\/0\/default\.(?:jpg|png|webp)$/.exec(imageUrl);
  return m ? `${m[1]}/info.json` : null;
}

/** Width/height from the first bytes of a JPEG (SOFn) or PNG (IHDR). Null if not found yet. */
export function imageSizeFromBytes(b: Uint8Array): { width: number; height: number } | null {
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (m === 0xda) return null;
    i += 2 + len;
  }
  return null;
}
