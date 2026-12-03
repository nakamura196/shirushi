/**
 * Place-point review screen: the pure rules the item screen uses (docs/design/geo-review.md).
 * Key mapping, which candidate is selected, what Space will do, and the map's fit bounds. No DOM here.
 */
import type { GeoCandidate, GeoItem } from '@/storage/types';

export type GeoKeyCommand =
  | { type: 'select'; n: number }
  | { type: 'accept' } // Space
  | { type: 'place' } // P
  | { type: 'keep_c' } // K
  | { type: 'none' } // N
  | { type: 'undo' } // U
  | { type: 'former' } // F
  | { type: 'prev' } // ArrowLeft
  | { type: 'next' }; // ArrowRight

export interface GeoKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** true when the event came from an input, textarea, select or a contenteditable */
  inField?: boolean;
}

/** Candidate numbers 1-6 select; anything with a modifier key, or typed in a field, is not ours. */
export const MAX_SELECT_KEYS = 6;

export function keyCommand(e: GeoKeyEvent, candidateCount: number): GeoKeyCommand | null {
  if (e.inField || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === ' ') return { type: 'accept' };
  if (/^[1-6]$/.test(e.key)) {
    const n = Number(e.key);
    return n <= Math.min(candidateCount, MAX_SELECT_KEYS) ? { type: 'select', n } : null;
  }
  switch (e.key.toLowerCase()) {
    case 'p':
      return { type: 'place' };
    case 'k':
      return { type: 'keep_c' };
    case 'n':
      return { type: 'none' };
    case 'u':
      return { type: 'undo' };
    case 'f':
      return { type: 'former' };
    case 'arrowleft':
      return { type: 'prev' };
    case 'arrowright':
      return { type: 'next' };
    default:
      return null;
  }
}

/** The candidate selected when the screen opens: the one already chosen (source geolod:<dict>/<id>), else the first. */
export function initialSelection(item: Pick<GeoItem, 'candidates' | 'source'>): number | null {
  const hit = item.candidates.find((c) => item.source === `geolod:${c.dict}/${c.id}`);
  return hit ? hit.n : (item.candidates[0]?.n ?? null);
}

export type SpaceAction =
  | { type: 'accept'; n: number }
  | { type: 'manual'; lat: number; lon: number }
  | { type: 'keep_c' }
  | { type: 'none' };

/**
 * What Space does now. A point placed on the map and not yet saved comes first; then the selected candidate;
 * with no candidates, keep the current (C) point; with neither, no point.
 */
export function spaceAction(s: {
  pending: { lat: number; lon: number } | null;
  selected: number | null;
  candidates: GeoCandidate[];
  hasC: boolean;
}): SpaceAction {
  if (s.pending) return { type: 'manual', lat: s.pending.lat, lon: s.pending.lon };
  if (s.selected !== null && s.candidates.some((c) => c.n === s.selected)) return { type: 'accept', n: s.selected };
  if (s.hasC) return { type: 'keep_c' };
  return { type: 'none' };
}

export interface LatLon {
  lat: number;
  lon: number;
}
export interface Bounds {
  sw: LatLon;
  ne: LatLon;
}

/** Smallest box shown, in degrees (about 1.1 km): a lone point or a tight cluster is not shown at street level. */
export const MIN_SPAN_DEG = 0.01;
/** The zoom the map never goes past when fitting. */
export const FIT_MAX_ZOOM = 14;
/** The zoom the map moves to when a candidate is chosen: close enough to see which building the pin is on. */
export const FOCUS_ZOOM = 17;

/** Bounds around the points, widened to at least MIN_SPAN_DEG on each side. null when there are no points. */
export function fitBoundsOf(points: LatLon[], minSpan = MIN_SPAN_DEG): Bounds | null {
  if (points.length === 0) return null;
  let s = Infinity;
  let w = Infinity;
  let n = -Infinity;
  let e = -Infinity;
  for (const p of points) {
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
    w = Math.min(w, p.lon);
    e = Math.max(e, p.lon);
  }
  const widen = (lo: number, hi: number): [number, number] => {
    const span = hi - lo;
    if (span >= minSpan) return [lo, hi];
    const mid = (lo + hi) / 2;
    return [mid - minSpan / 2, mid + minSpan / 2];
  };
  const [s2, n2] = widen(s, n);
  const [w2, e2] = widen(w, e);
  return { sw: { lat: s2, lon: w2 }, ne: { lat: n2, lon: e2 } };
}

/** Great-circle distance in km. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const R = 6371.0088;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "850 m" under 1 km, else "1.13 km". */
export function formatKm(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(2)} km`;
}
