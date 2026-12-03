/**
 * Validation of note write requests (POST /canvases/{id}/notes, PATCH /notes/{id}). Pure, no I/O.
 *
 * The storage layer (storage/d1/notes.ts) already checks the geometry; this file checks the
 * HTTP body: types, sizes, and the HTML body (sanitised with the same allow-list the editor renders).
 * Errors are `NoteInputError` with a message that is safe to return as a 400.
 */

import { FIELD_LIMITS } from './fields';
import { sanitizeNoteHtml } from './noteHtml';
import type { NoteInput, NoteMetadataItem, NotePoint, NoteShape } from './notes';

export class NoteInputError extends Error {}

export const NOTE_LIMITS = {
  body: 20000,
  points: 2000,
  metadata: 100,
  label: 200,
  value: FIELD_LIMITS.value,
  tags: 50,
  tag: 100,
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function readShape(v: unknown): NoteShape {
  if (v === 'rect' || v === 'polygon') return v;
  throw new NoteInputError('shape は "rect" か "polygon" です');
}

function readBox(v: unknown): [number, number, number, number] {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(finite)) {
    throw new NoteInputError('b は [x1, y1, x2, y2] の数の配列です');
  }
  const [x1, y1, x2, y2] = v as number[];
  if (!(x1 < x2) || !(y1 < y2)) throw new NoteInputError('b は x1 < x2, y1 < y2 です');
  return [x1, y1, x2, y2];
}

function readPoints(v: unknown): NotePoint[] {
  if (!Array.isArray(v) || v.length < 3 || v.length > NOTE_LIMITS.points) {
    throw new NoteInputError(`points は 3〜${NOTE_LIMITS.points} 点の配列です`);
  }
  return v.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) {
      throw new NoteInputError('points の各点は [x, y] の数です');
    }
    // Two decimals are plenty for image pixels and keep the JSON column small.
    return [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as NotePoint;
  });
}

function readBodyFormat(v: unknown): 'plain' | 'html' {
  if (v === 'plain' || v === 'html') return v;
  throw new NoteInputError('bodyFormat は "plain" か "html" です');
}

function readBody(v: unknown, format: 'plain' | 'html'): string {
  if (typeof v !== 'string') throw new NoteInputError('body は文字列です');
  if (v.length > NOTE_LIMITS.body) throw new NoteInputError(`body は ${NOTE_LIMITS.body} 文字までです`);
  return format === 'html' ? sanitizeNoteHtml(v) : v;
}

/** Label/value list. Rows with an empty label are dropped (an empty row in the editor is not data). */
export function readNoteMetadata(v: unknown): NoteMetadataItem[] {
  if (!Array.isArray(v) || v.length > NOTE_LIMITS.metadata) {
    throw new NoteInputError(`metadata は ${NOTE_LIMITS.metadata} 件までの配列です`);
  }
  const out: NoteMetadataItem[] = [];
  for (const x of v) {
    if (!isRecord(x) || typeof x.label !== 'string' || typeof x.value !== 'string') {
      throw new NoteInputError('metadata の各行は {label, value} の文字列です');
    }
    const label = x.label.trim();
    if (!label) continue;
    if (label.length > NOTE_LIMITS.label) throw new NoteInputError(`metadata の label は ${NOTE_LIMITS.label} 文字までです`);
    if (x.value.length > NOTE_LIMITS.value) throw new NoteInputError(`metadata の value は ${NOTE_LIMITS.value} 文字までです`);
    out.push({ label, value: x.value });
  }
  return out;
}

/** Tags: trimmed, empty dropped, duplicates removed (first one wins), order kept. */
export function readNoteTags(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > NOTE_LIMITS.tags) {
    throw new NoteInputError(`tags は ${NOTE_LIMITS.tags} 件までの配列です`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') throw new NoteInputError('tags は文字列の配列です');
    const t = x.trim();
    if (!t || seen.has(t)) continue;
    if (t.length > NOTE_LIMITS.tag) throw new NoteInputError(`tag は ${NOTE_LIMITS.tag} 文字までです`);
    seen.add(t);
    out.push(t);
  }
  return out;
}

const PROVENANCES = ['auto', 'imported', 'fixed', 'rejected'] as const;
type NoteProvenance = (typeof PROVENANCES)[number];

function readProvenance(v: unknown): NoteProvenance {
  if (typeof v === 'string' && (PROVENANCES as readonly string[]).includes(v)) return v as NoteProvenance;
  throw new NoteInputError('provenance の値が不正です');
}

/**
 * Body of POST /canvases/{id}/notes.
 * `provenance` and `sourceRef` exist so that undoing a delete can bring the note back as it was
 * (the same idea as POST /canvases/{id}/kaos).
 */
export function parseNoteCreate(body: Record<string, unknown>): NoteInput {
  const shape = readShape(body.shape);
  const bodyFormat = body.bodyFormat === undefined ? 'plain' : readBodyFormat(body.bodyFormat);
  const input: NoteInput = { shape, bodyFormat };
  if (shape === 'rect') input.b = readBox(body.b);
  else input.points = readPoints(body.points);
  if (body.body !== undefined) input.body = readBody(body.body, bodyFormat);
  if (body.metadata !== undefined && body.metadata !== null) input.metadata = readNoteMetadata(body.metadata);
  if (body.tags !== undefined && body.tags !== null) input.tags = readNoteTags(body.tags);
  if (body.provenance !== undefined) input.provenance = readProvenance(body.provenance);
  if (typeof body.sourceRef === 'string') input.sourceRef = body.sourceRef.slice(0, 500);
  return input;
}

export interface NotePatch {
  shape?: NoteShape;
  points?: NotePoint[];
  b?: [number, number, number, number];
  body?: string;
  bodyFormat?: 'plain' | 'html';
  metadata?: NoteMetadataItem[];
  tags?: string[];
  provenance?: NoteProvenance;
}

/**
 * Body of PATCH /notes/{id}. Only the keys that are present are changed.
 * `currentFormat` is the stored body_format, used to sanitise a body sent without `bodyFormat`.
 * Switching shape needs its geometry: rect needs `b`, polygon needs `points`.
 */
export function parseNotePatch(body: Record<string, unknown>, currentFormat: 'plain' | 'html'): NotePatch {
  const patch: NotePatch = {};
  if (body.shape !== undefined) patch.shape = readShape(body.shape);
  if (body.b !== undefined) patch.b = readBox(body.b);
  if (body.points !== undefined) patch.points = readPoints(body.points);
  if (patch.shape === 'rect' && !patch.b) throw new NoteInputError('shape を rect にするときは b が要ります');
  if (patch.shape === 'polygon' && !patch.points) throw new NoteInputError('shape を polygon にするときは points が要ります');
  if (body.bodyFormat !== undefined) patch.bodyFormat = readBodyFormat(body.bodyFormat);
  if (body.body !== undefined) patch.body = readBody(body.body, patch.bodyFormat ?? currentFormat);
  if (body.metadata !== undefined) patch.metadata = body.metadata === null ? [] : readNoteMetadata(body.metadata);
  if (body.tags !== undefined) patch.tags = body.tags === null ? [] : readNoteTags(body.tags);
  if (body.provenance !== undefined) patch.provenance = readProvenance(body.provenance);
  return patch;
}
