/**
 * Geometry for the note layer of the canvas editor. Pure, no React.
 * Coordinates are image pixels with y pointing down (same as chars / kaos).
 */

import type { NotePoint } from '@/domain/notes';
import type { BBox } from '@/storage/types';

/** Shoelace sum in y-down coordinates. Negative for TL -> BL -> BR -> TR (counter-clockwise on screen). */
export function signedArea(pts: readonly NotePoint[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

/**
 * anno's rule for 4-point polygons (iiif-annotator docs/rotated-annotation.ja.md):
 * vertices go top-left -> bottom-left -> bottom-right -> top-right **of the text**, so the rotation is
 * the angle of the edge vertex 0 -> vertex 3.
 *
 * "Top-left of the text" is not the image's top-left (anno's own example of vertical text has it at the
 * image's bottom-left), so we cannot pick it from the coordinates. The first clicked vertex is taken as the
 * text's top-left; if the user went round the other way (TL -> TR -> BR -> BL), the other three are reversed
 * so the winding matches the rule. Other point counts are returned unchanged (no rule for them).
 */
export function normalizeQuadOrder(pts: readonly NotePoint[]): NotePoint[] {
  const out = pts.map((p) => [p[0], p[1]] as NotePoint);
  if (out.length !== 4) return out;
  if (signedArea(out) > 0) return [out[0], out[3], out[2], out[1]];
  return out;
}

/** Rotation in degrees for a 4-point note, IIIF style (clockwise positive, 0..360). null for other shapes. */
export function quadRotation(pts: readonly NotePoint[]): number | null {
  if (pts.length !== 4) return null;
  const [tl, , , tr] = pts;
  const angle = (Math.atan2(tr[1] - tl[1], tr[0] - tl[0]) * 180) / Math.PI;
  const r = -angle;
  return Math.round(((r % 360) + 360) % 360);
}

export function pointInPolygon(p: { x: number; y: number }, pts: readonly NotePoint[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonBox(pts: readonly NotePoint[]): BBox {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))];
}

/** Polygon area (absolute), used to pick the smallest of overlapping notes. */
export const polygonArea = (pts: readonly NotePoint[]): number => Math.abs(signedArea(pts));

export function translatePoints(pts: readonly NotePoint[], dx: number, dy: number): NotePoint[] {
  return pts.map((p) => [round2(p[0] + dx), round2(p[1] + dy)] as NotePoint);
}

export function movePoint(pts: readonly NotePoint[], index: number, to: { x: number; y: number }): NotePoint[] {
  return pts.map((p, i) => (i === index ? ([round2(to.x), round2(to.y)] as NotePoint) : ([p[0], p[1]] as NotePoint)));
}

/** Index of the vertex within `h` of `p` (nearest wins), or -1. */
export function vertexAt(pts: readonly NotePoint[], p: { x: number; y: number }, h: number): number {
  let best = -1;
  let bestD = Infinity;
  pts.forEach(([x, y], i) => {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= h && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** SVG `points` attribute. */
export const svgPoints = (pts: readonly NotePoint[]): string => pts.map((p) => `${p[0]},${p[1]}`).join(' ');

/** A polygon that can be saved: at least 3 points and some area (not all on one line). */
export const isDrawablePolygon = (pts: readonly NotePoint[]): boolean => pts.length >= 3 && polygonArea(pts) >= 4;

const round2 = (n: number) => Math.round(n * 100) / 100;
