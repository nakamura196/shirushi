/**
 * NDL Koten OCR-Lite (line layout + line recogniser): the pure parts. No I/O, no ONNX, no canvas.
 *
 * Ported from the in-browser implementation in nakamura196/iiif-annotator, which used the npm
 * package @nakamura196/ndl-koten-ocr-web (web port of NDL Lab's ndlkotenocr-lite, CC BY 4.0).
 * Everything that runs a model lives in ./adapter.ts; this file only turns model output into notes,
 * so it can be unit-tested with small fixtures and later shared (e.g. with tei-iiif-editor).
 *
 * Kept free of imports from the rest of the app except the NoteInput type, so the whole
 * koten-ocr/ folder can become a standalone package.
 */
import type { NoteInput } from '@/domain/notes';

/** A line box as the layout model (RTMDet) reports it. Pixel coordinates of the full image. */
export interface LineDet {
  xyxy: [number, number, number, number];
  conf: number;
  className: string;
}

export interface RecognizedLine extends LineDet {
  text: string;
}

export interface OcrOptions {
  /** Layout score threshold (ndl.yaml: 0.3). */
  scoreThreshold: number;
  /** IoU for suppressing overlapping lines (ndl.yaml: 0.4). */
  nmsIou: number;
  /** Vertical writing (right-to-left columns). ndl.yaml: true. */
  vertical: boolean;
  /**
   * Layout classes to read. The RTMDet model also reports blocks (figures, tables, pillars ...);
   * reading those yields garbage, so by default only text lines are kept.
   */
  classes: readonly string[];
}

export const KOTEN_OCR_TAG = 'OCR';

export const DEFAULT_OCR_OPTIONS: OcrOptions = {
  scoreThreshold: 0.3,
  nmsIou: 0.4,
  vertical: true,
  classes: ['line_main', 'line_caption', 'line_ad', 'line_note'],
};

// --- charset (NDLmoji.yaml) -------------------------------------------------

/**
 * `model.charset_train` of NDLmoji.yaml, as an array of characters (code points).
 * A tiny reader for one double-quoted scalar, so no YAML library is needed.
 */
export function parseCharset(yamlText: string): string[] {
  const m = /^\s*charset_train:\s*("(?:[^"\\\n]|\\.)*")\s*$/m.exec(yamlText);
  if (!m) throw new Error('charset_train not found in the charset file');
  let s: unknown;
  try {
    s = JSON.parse(m[1]); // YAML double-quoted escapes used here (\\ \" \uXXXX) are valid JSON
  } catch {
    throw new Error('charset_train could not be read');
  }
  if (typeof s !== 'string' || s.length === 0) throw new Error('charset_train is empty');
  return Array.from(s); // by code point: the charset contains characters outside the BMP
}

// --- PARSeq decoding ----------------------------------------------------------

/**
 * Greedy decode of PARSeq logits `[seq, vocab]` (row-major, batch 1).
 * Token 0 = end of sequence, 1..3 = other specials (skipped).
 * Exactly as the original: the charset index is `token - 1`, and consecutive
 * identical ids are collapsed (the original Python does the same).
 */
export function decodeParseq(
  logits: ArrayLike<number>,
  seqLength: number,
  vocabSize: number,
  charList: readonly string[],
): string {
  const ids: number[] = [];
  for (let i = 0; i < seqLength; i++) {
    let best = 0;
    let bestScore = -Infinity;
    const off = i * vocabSize;
    for (let j = 0; j < vocabSize; j++) {
      const v = logits[off + j];
      if (v > bestScore) {
        bestScore = v;
        best = j;
      }
    }
    if (best === 0) break; // <eos>
    if (best < 4) continue; // <s> </s> <pad> <unk>
    ids.push(best - 1);
  }
  let out = '';
  let prev = -1;
  for (const id of ids) {
    if (id !== prev) out += charList[id] ?? '';
    prev = id;
  }
  return out;
}

// --- layout post-processing -----------------------------------------------------

const iou = (a: LineDet['xyxy'], b: LineDet['xyxy']): number => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return ua > 0 ? inter / ua : 0;
};

/** Keep the text lines worth reading: class filter, score threshold, NMS. Highest score first. */
export function selectLines(dets: readonly LineDet[], opts: OcrOptions = DEFAULT_OCR_OPTIONS): LineDet[] {
  const wanted = new Set(opts.classes);
  const sorted = dets
    .filter((d) => wanted.has(d.className) && d.conf >= opts.scoreThreshold)
    .sort((a, b) => b.conf - a.conf);
  const kept: LineDet[] = [];
  for (const d of sorted) {
    if (kept.every((k) => iou(k.xyxy, d.xyxy) <= opts.nmsIou)) kept.push(d);
  }
  return kept;
}

/**
 * Reading order of lines. Vertical writing: columns right to left, top to bottom within a column
 * (lines whose centres are within half the narrower width are one column). Horizontal: the transpose.
 * A simple column rule instead of the original's XY-cut; notes carry no order field, so this
 * only sets the order in which they are created.
 */
export function orderLines<T extends { xyxy: [number, number, number, number] }>(lines: readonly T[], vertical: boolean): T[] {
  // Work on a "major" axis (column direction) and a "minor" axis (along the line).
  const major = (l: T) => (vertical ? (l.xyxy[0] + l.xyxy[2]) / 2 : (l.xyxy[1] + l.xyxy[3]) / 2);
  const minor = (l: T) => (vertical ? l.xyxy[1] : l.xyxy[0]);
  const thick = (l: T) => (vertical ? l.xyxy[2] - l.xyxy[0] : l.xyxy[3] - l.xyxy[1]);
  const sign = vertical ? -1 : 1; // vertical: right (large x) first
  const sorted = [...lines].sort((a, b) => sign * (major(a) - major(b)));
  const groups: T[][] = [];
  let anchor = 0;
  let anchorThick = 0;
  for (const l of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(major(l) - anchor) <= 0.5 * Math.min(thick(l), anchorThick)) {
      g.push(l);
    } else {
      groups.push([l]);
      anchor = major(l);
      anchorThick = thick(l);
    }
  }
  return groups.flatMap((g) => g.sort((a, b) => minor(a) - minor(b)));
}

/** The pixel rectangle to cut out for one line (clamped to the image, at least 1x1). */
export function cropRect(
  xyxy: LineDet['xyxy'],
  imgW: number,
  imgH: number,
): { x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(imgW - 1, Math.round(xyxy[0])));
  const y = Math.max(0, Math.min(imgH - 1, Math.round(xyxy[1])));
  const w = Math.max(1, Math.min(Math.round(xyxy[2] - xyxy[0]), imgW - x));
  const h = Math.max(1, Math.min(Math.round(xyxy[3] - xyxy[1]), imgH - y));
  return { x, y, w, h };
}

// --- notes ------------------------------------------------------------------

/**
 * Recognised lines → notes. One rectangle note per line, body = the text, tag `OCR`,
 * provenance `auto`. Empty text and degenerate boxes are dropped. Order is kept.
 */
export function linesToNotes(lines: readonly RecognizedLine[], imgW: number, imgH: number): NoteInput[] {
  const notes: NoteInput[] = [];
  for (const l of lines) {
    const text = l.text.trim();
    if (text === '') continue;
    const x1 = Math.max(0, Math.round(l.xyxy[0]));
    const y1 = Math.max(0, Math.round(l.xyxy[1]));
    const x2 = Math.min(imgW, Math.round(l.xyxy[2]));
    const y2 = Math.min(imgH, Math.round(l.xyxy[3]));
    if (!(x1 < x2) || !(y1 < y2)) continue;
    notes.push({
      shape: 'rect',
      b: [x1, y1, x2, y2],
      body: text,
      bodyFormat: 'plain',
      tags: [KOTEN_OCR_TAG],
      provenance: 'auto',
    });
  }
  return notes;
}
