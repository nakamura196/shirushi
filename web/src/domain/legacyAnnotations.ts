/**
 * Compatibility layer for anno's `GET /api/annotations` (iiif-annotator, src/app/api/annotations/route.ts).
 *
 * Pure functions, no I/O. They turn Studio notes (image pixels) into anno's JSON shape (canvas coordinates)
 * so the "kojima archive" ingest keeps working after anno stops. The shim is read-only and temporary:
 * remove it (and /api/annotations) once kojima reads /api/v1.
 *
 * The shapes below mirror anno's `SerializedAnnotation` (src/lib/annotations/store.ts) and the target built by
 * the editor (src/lib/utils/annotationConverter.ts: `convertTarget`, `xywhToSvgPath`).
 */

import type { LegacyNoteRow } from '@/storage/types';
import { iiifScale } from './exportRows';

export interface LegacyItem {
  id: string;
  motivation: 'commenting';
  type: 'Annotation';
  body: { type: 'TextualBody'; value: string };
  target: {
    selector: { type: 'FragmentSelector' | 'SvgSelector'; value: string }[];
    source: { id: string; partOf: { id: string; type: 'Manifest' }; type: 'Canvas' };
  };
  metadata?: { label: string; value: string }[];
  tags?: string[];
  userName: string | null;
  manifestId: string;
  canvasId: string;
  userId: string;
  created: string | null;
  modified: string | null;
}

export interface LegacyByManifest {
  manifestId: string;
  items: LegacyItem[];
}

export interface LegacySummary {
  manifestId: string;
  total: number;
  canvases: { canvasId: string; count: number }[];
}

// --- tag filter (same grammar as anno: `OCR`, `-OCR`, `A,-B`) ------------------------------------------------

export interface TagFilter {
  include: string[];
  exclude: string[];
}

export function parseTagFilter(raw: string | null | undefined): TagFilter | null {
  if (!raw) return null;
  const include: string[] = [];
  const exclude: string[] = [];
  for (const tok of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (tok.startsWith('-')) {
      const t = tok.slice(1).trim();
      if (t) exclude.push(t);
    } else {
      include.push(tok);
    }
  }
  return include.length || exclude.length ? { include, exclude } : null;
}

/** include: has at least one (OR); exclude: has none. */
export function matchesTagFilter(tags: readonly string[] | undefined, f: TagFilter): boolean {
  const t = tags ?? [];
  if (f.exclude.some((x) => t.includes(x))) return false;
  if (f.include.length && !f.include.some((x) => t.includes(x))) return false;
  return true;
}

// --- geometry --------------------------------------------------------------------------------------------------

/** Same output as anno's `xywhToSvgPath` (including its unclosed <path>), so consumers see what anno stored. */
export function rectSvg(x: number, y: number, w: number, h: number): string {
  const xf = x.toFixed(5);
  const bottom = (y + h).toFixed(5);
  const top = y.toFixed(5);
  const right = (x + w).toFixed(5);
  const d = `M ${xf},${bottom} L ${xf},${top} L ${right},${top} L ${right},${bottom} Z`;
  return `<svg xmlns='http://www.w3.org/2000/svg'><path xmlns="http://www.w3.org/2000/svg" d="${d}"></svg>`;
}

const num = (n: number): string => String(Math.round(n * 100) / 100);

function polygonSvg(points: readonly (readonly [number, number])[]): string {
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${num(x)} ${num(y)}`).join(' ') + ' Z';
  return `<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}" /></svg>`;
}

/** Selectors in canvas coordinates: [FragmentSelector (bbox), SvgSelector (outline)] — anno's stored order. */
export function noteSelectors(row: LegacyNoteRow): LegacyItem['target']['selector'] {
  const [sx, sy] = iiifScale(row);
  const { note } = row;
  if (note.shape === 'polygon' && note.points && note.points.length >= 3) {
    const pts = note.points.map(([x, y]) => [x * sx, y * sy] as [number, number]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.round(Math.min(...xs));
    const y = Math.round(Math.min(...ys));
    const w = Math.round(Math.max(...xs) - Math.min(...xs));
    const h = Math.round(Math.max(...ys) - Math.min(...ys));
    return [
      { type: 'FragmentSelector', value: `xywh=${x},${y},${w},${h}` },
      { type: 'SvgSelector', value: polygonSvg(pts) },
    ];
  }
  const [x1, y1, x2, y2] = note.b;
  const x = Math.round(x1 * sx);
  const y = Math.round(y1 * sy);
  const w = Math.max(1, Math.round(x2 * sx) - x);
  const h = Math.max(1, Math.round(y2 * sy) - y);
  return [
    { type: 'FragmentSelector', value: `xywh=${x},${y},${w},${h}` },
    { type: 'SvgSelector', value: rectSvg(x, y, w, h) },
  ];
}

/**
 * One note as an anno item. `userId` is the id anno knew the person by: the Firebase uid for a migrated user
 * (`google_sub = 'firebase:<uid>'`), otherwise the Studio user id.
 */
export function noteToLegacyItem(row: LegacyNoteRow, userId: string): LegacyItem {
  const { note } = row;
  const item: LegacyItem = {
    // An imported note keeps anno's original id, so a consumer that dedupes on id sees no change.
    id: note.sourceRef ?? note.id,
    motivation: 'commenting',
    type: 'Annotation',
    body: { type: 'TextualBody', value: note.body },
    target: {
      selector: noteSelectors(row),
      source: { id: row.iiifCanvasId, partOf: { id: row.manifestUrl, type: 'Manifest' }, type: 'Canvas' },
    },
    userName: null,
    manifestId: row.manifestUrl,
    canvasId: row.iiifCanvasId,
    userId,
    created: note.createdAt ?? null,
    modified: note.updatedAt ?? null,
  };
  if (note.metadata.length > 0) item.metadata = note.metadata.map((m) => ({ label: m.label, value: m.value }));
  if (note.tags.length > 0) item.tags = [...note.tags];
  return item;
}

/** The user id to show: the original Firebase uid for migrated users. */
export function legacyUserId(user: { id: string; googleSub: string }): string {
  return user.googleSub.startsWith('firebase:') ? user.googleSub.slice('firebase:'.length) : user.id;
}

export function filterItemsByTag(items: LegacyItem[], f: TagFilter | null): LegacyItem[] {
  return f ? items.filter((it) => matchesTagFilter(it.tags, f)) : items;
}

/** `annotations: [{manifestId, items}]` in the order of the requested manifests (an empty entry for none). */
export function groupByManifest(items: LegacyItem[], manifestIds: string[]): LegacyByManifest[] {
  return manifestIds.map((manifestId) => ({ manifestId, items: items.filter((it) => it.manifestId === manifestId) }));
}

/** `summary=1`: counts per manifest and canvas, biggest manifest first (as anno does). */
export function summarize(items: LegacyItem[]): LegacySummary[] {
  const by = new Map<string, Map<string, number>>();
  for (const it of items) {
    const m = by.get(it.manifestId) ?? new Map<string, number>();
    m.set(it.canvasId, (m.get(it.canvasId) ?? 0) + 1);
    by.set(it.manifestId, m);
  }
  const out: LegacySummary[] = [];
  for (const [manifestId, m] of by) {
    const canvases = [...m.entries()].map(([canvasId, count]) => ({ canvasId, count }));
    out.push({ manifestId, total: canvases.reduce((s, c) => s + c.count, 0), canvases });
  }
  return out.sort((a, b) => b.total - a.total);
}

export const LEGACY_GONE_MESSAGE =
  'This write endpoint of the old anno API is no longer available. Use the Studio API under /api/v1 ' +
  '(see /api/openapi). GET /api/annotations stays as a read-only compatibility endpoint for a while.';
