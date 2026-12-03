/**
 * anno selectors → note geometry. Pure.
 *
 * anno stores a `FragmentSelector` (`xywh=x,y,w,h`, always plain, in IIIF **canvas** coordinates)
 * and usually an `SvgSelector` (Annotorious: `<polygon points>` or `<path d>`, same coordinates).
 * The SVG is the shape when present; the xywh is its bounding box.
 *
 * Notes store image pixels (migrations/0032), so `scaleGeometry` converts with the ratio
 * served-image size / canvas size. Notes keep points only, so curved paths are reduced to their
 * on-curve points and multi-path SVGs to the largest ring; both are flagged for the report.
 */

import type { NotePoint } from '@/domain/notes';

export type CanvasGeometry =
  | { shape: 'rect'; b: [number, number, number, number] }
  | { shape: 'polygon'; points: NotePoint[] };

export interface GeometryFlags {
  /** The path had curve commands (C/S/Q/T/A); only on-curve points were kept. */
  curve?: boolean;
  /** Several rings (several <path>/<polygon> or several M); the largest was kept. */
  multiPath?: number;
  /** An SVG was present but unusable; the xywh rectangle was used instead. */
  svgFallback?: boolean;
}

export interface ParsedGeometry {
  geometry: CanvasGeometry;
  flags: GeometryFlags;
}

type Sel = { type?: string; value?: string };

function selectors(target: unknown): Sel[] {
  if (!target || typeof target !== 'object') return [];
  const s = (target as { selector?: unknown }).selector;
  const list = Array.isArray(s) ? s : s ? [s] : [];
  return list.filter((x): x is Sel => !!x && typeof x === 'object');
}

/** `xywh=` / `xywh=pixel:` from a FragmentSelector value or a `…#xywh=` target string. */
export function parseXywh(v: string | undefined | null): [number, number, number, number] | null {
  if (!v) return null;
  const m = /xywh=(?:pixel:)?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(v);
  if (!m) return null;
  const [x, y, w, h] = m.slice(1).map(Number);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return [x, y, x + w, y + h];
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** Rings of one path `d`. Each M starts a ring. Curves keep only their end points. */
export function parsePathD(d: string): { rings: NotePoint[][]; curve: boolean } {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const rings: NotePoint[][] = [];
  let ring: NotePoint[] = [];
  let curve = false;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let i = 0;
  const num = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const push = () => ring.push([cx, cy]);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      if (ring.length) rings.push(ring);
      ring = [];
      cx = sx;
      cy = sy;
      cmd = '';
      continue;
    }
    // Number of arguments per command; the end point is the last pair (A: last 2 of 7).
    const argc = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[C as 'M'];
    if (!argc) { i++; continue; }
    let first = true;
    while (isNum()) {
      const a: number[] = [];
      for (let k = 0; k < argc && isNum(); k++) a.push(num());
      if (a.length < argc) break;
      if (C === 'H') cx = rel ? cx + a[0] : a[0];
      else if (C === 'V') cy = rel ? cy + a[0] : a[0];
      else {
        const ex = a[argc - 2];
        const ey = a[argc - 1];
        cx = rel ? cx + ex : ex;
        cy = rel ? cy + ey : ey;
      }
      if (C === 'M' && first) {
        if (ring.length) rings.push(ring);
        ring = [];
        sx = cx;
        sy = cy;
      }
      if (C !== 'M' && C !== 'L' && C !== 'H' && C !== 'V') curve = true;
      push();
      first = false;
      // Extra pairs after M are implicit L.
      if (C === 'M') cmd = rel ? 'l' : 'L';
    }
  }
  if (ring.length) rings.push(ring);
  return { rings, curve };
}

function ringsOfSvg(svg: string): { rings: NotePoint[][]; curve: boolean } {
  const rings: NotePoint[][] = [];
  let curve = false;
  for (const m of svg.matchAll(/<polygon\b[^>]*\bpoints\s*=\s*["']([^"']*)["']/gi)) {
    const nums = (m[1].match(NUM) ?? []).map(Number);
    const pts: NotePoint[] = [];
    for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k], nums[k + 1]]);
    rings.push(pts);
  }
  for (const m of svg.matchAll(/<path\b[^>]*\sd\s*=\s*["']([^"']*)["']/gi)) {
    const r = parsePathD(m[1]);
    rings.push(...r.rings);
    curve ||= r.curve;
  }
  for (const m of svg.matchAll(/<rect\b([^>]*)>/gi)) {
    const at = (n: string) => Number(new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`).exec(m[1])?.[1]);
    const [x, y, w, h] = [at('x') || 0, at('y') || 0, at('width'), at('height')];
    if (w > 0 && h > 0) rings.push([[x, y], [x, y + h], [x + w, y + h], [x + w, y]]);
  }
  return { rings, curve };
}

function area(pts: NotePoint[]): number {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const [x1, y1] = pts[k];
    const [x2, y2] = pts[(k + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

function dedupeRing(pts: NotePoint[]): NotePoint[] {
  const out: NotePoint[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
}

const bboxOf = (pts: NotePoint[]): [number, number, number, number] => [
  Math.min(...pts.map((p) => p[0])),
  Math.min(...pts.map((p) => p[1])),
  Math.max(...pts.map((p) => p[0])),
  Math.max(...pts.map((p) => p[1])),
];

/** True when the ring is an axis-aligned rectangle (≤ 2 distinct x and y at 0.1 px). */
function isAxisRect(pts: NotePoint[]): boolean {
  if (pts.length !== 4) return false;
  const xs = new Set(pts.map((p) => p[0].toFixed(1)));
  const ys = new Set(pts.map((p) => p[1].toFixed(1)));
  return xs.size === 2 && ys.size === 2;
}

/** Geometry of one anno item in canvas coordinates, or null when it has none usable. */
export function geometryFromTarget(target: unknown): ParsedGeometry | null {
  const sels = selectors(target);
  const frag = sels.find((s) => s.type === 'FragmentSelector')?.value
    ?? (typeof target === 'string' ? target : (target as { source?: unknown } | null)?.source as string | undefined);
  const xywh = parseXywh(typeof frag === 'string' ? frag : null);
  const svg = sels.find((s) => s.type === 'SvgSelector')?.value;
  const flags: GeometryFlags = {};

  if (svg) {
    const { rings: raw, curve } = ringsOfSvg(svg);
    const rings = raw.map(dedupeRing).filter((r) => r.length >= 3 && area(r) > 0);
    if (rings.length) {
      if (curve) flags.curve = true;
      if (rings.length > 1) flags.multiPath = rings.length;
      const best = rings.reduce((a, b) => (area(b) > area(a) ? b : a));
      if (isAxisRect(best)) return { geometry: { shape: 'rect', b: bboxOf(best) }, flags };
      return { geometry: { shape: 'polygon', points: best }, flags };
    }
    flags.svgFallback = true;
  }
  if (xywh) return { geometry: { shape: 'rect', b: xywh }, flags };
  return null;
}

/** Canvas coordinates → image pixels. sx = imageWidth / canvasWidth, sy likewise. */
export function scaleGeometry(g: CanvasGeometry, sx: number, sy: number): CanvasGeometry {
  const r = (n: number) => Math.round(n * 100) / 100;
  if (g.shape === 'rect') return { shape: 'rect', b: [r(g.b[0] * sx), r(g.b[1] * sy), r(g.b[2] * sx), r(g.b[3] * sy)] };
  return { shape: 'polygon', points: g.points.map(([x, y]) => [r(x * sx), r(y * sy)] as NotePoint) };
}

export function geometryExtent(g: CanvasGeometry): { maxX: number; maxY: number } {
  if (g.shape === 'rect') return { maxX: g.b[2], maxY: g.b[3] };
  return { maxX: Math.max(...g.points.map((p) => p[0])), maxY: Math.max(...g.points.map((p) => p[1])) };
}
