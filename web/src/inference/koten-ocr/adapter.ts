/**
 * The `koten-ocr` runtime: NDL Koten OCR-Lite in the browser (onnxruntime-web).
 *
 *   1. layout  RTMDet  (files.layout)     full page  → line boxes   (rtmdet.ts, shared code)
 *   2. recog   PARSeq  (files.recognizer) one line   → text         (input [1,3,32,384], tiny-10)
 *   3. post    postprocess.ts             lines      → NoteInput[]
 *
 * The pure steps are in ./postprocess.ts (tested). This file needs a browser (OffscreenCanvas,
 * IndexedDB, onnxruntime-web) and is not run in unit tests.
 *
 * Model files: https://huggingface.co/nakamura196/ndl-koten-ocr-web-models (CC BY 4.0, NDL Lab).
 */
import type { NoteInput } from '@/domain/notes';
import type { ModelEntry } from '../config';
import { loadModelBuffer } from '../model-cache';
import { loadOrt, type Ort } from '../ort';
import type { Drawable } from '../ort-yolo';
import { detectLinesWith } from '../rtmdet';
import {
  DEFAULT_OCR_OPTIONS,
  cropRect,
  decodeParseq,
  linesToNotes,
  orderLines,
  parseCharset,
  selectLines,
  type OcrOptions,
  type RecognizedLine,
} from './postprocess';

const REC_H = 32;
const REC_W = 384;

export interface KotenOcrProgress {
  phase: 'download' | 'layout' | 'recognize';
  /** 0..1 within the phase */
  ratio: number;
}

export interface KotenOcrSession {
  layout: Ort.InferenceSession;
  recognizer: Ort.InferenceSession;
  charList: string[];
}

const sessions = new Map<string, Promise<KotenOcrSession>>();

/** Load (and cache per entry version) the two sessions and the charset. */
export function loadKotenOcr(
  entry: ModelEntry,
  onProgress?: (p: KotenOcrProgress) => void,
): Promise<KotenOcrSession> {
  const key = entry.version;
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const ort = await loadOrt();
      const opts = { executionProviders: ['wasm'] } as Ort.InferenceSession.SessionOptions;
      const fetchSession = async (url: string, lo: number, hi: number) => {
        const buf = await loadModelBuffer(url, (d) =>
          onProgress?.({ phase: 'download', ratio: lo + (hi - lo) * (d.total ? d.loaded / d.total : 0) }),
        );
        return ort.InferenceSession.create(new Uint8Array(buf), opts);
      };
      const layout = await fetchSession(entry.files.layout, 0, 0.5);
      const recognizer = await fetchSession(entry.files.recognizer, 0.5, 1);
      const res = await fetch(entry.files.charset, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error(`charset fetch failed: HTTP ${res.status}`);
      return { layout, recognizer, charList: parseCharset(await res.text()) };
    })();
    p.catch(() => sessions.delete(key)); // let the next call retry
    sessions.set(key, p);
  }
  return p;
}

/** One line crop → PARSeq input. Vertical lines (taller than wide) are rotated 90° counter-clockwise. */
function lineTensor(src: Drawable, rect: { x: number; y: number; w: number; h: number }): Float32Array {
  const rotate = rect.h > rect.w;
  const cw = rotate ? rect.h : rect.w;
  const ch = rotate ? rect.w : rect.h;
  const tmp = new OffscreenCanvas(cw, ch);
  const tctx = tmp.getContext('2d')!;
  if (rotate) {
    tctx.translate(cw / 2, ch / 2);
    tctx.rotate(-Math.PI / 2);
    tctx.translate(-rect.w / 2, -rect.h / 2);
  }
  tctx.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  // fixed-size resize, aspect ratio ignored (same as the Python original)
  const out = new OffscreenCanvas(REC_W, REC_H);
  const octx = out.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(tmp, 0, 0, cw, ch, 0, 0, REC_W, REC_H);
  const { data } = octx.getImageData(0, 0, REC_W, REC_H);
  const plane = REC_W * REC_H;
  const t = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) t[c * plane + i] = 2 * (data[i * 4 + c] / 255 - 0.5); // [-1, 1]
  }
  return t;
}

/**
 * Read all text lines of one image and return them as notes (rect + text, tag `OCR`).
 * `src` is the full-resolution image (or any scale: coordinates come back in `width`×`height` space).
 */
export async function runKotenOcr(
  entry: ModelEntry,
  src: Drawable,
  width: number,
  height: number,
  opts: Partial<OcrOptions> = {},
  onProgress?: (p: KotenOcrProgress) => void,
): Promise<NoteInput[]> {
  const o: OcrOptions = { ...DEFAULT_OCR_OPTIONS, scoreThreshold: entry.defaults.conf ?? 0.3, nmsIou: entry.defaults.iou ?? 0.4, ...opts };
  const s = await loadKotenOcr(entry, onProgress);
  const ort = await loadOrt();

  onProgress?.({ phase: 'layout', ratio: 0 });
  const dets = await detectLinesWith(s.layout, src, width, height, 0); // threshold applied in selectLines
  const lines = orderLines(selectLines(dets, o), o.vertical);

  const recognized: RecognizedLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const tensor = new ort.Tensor('float32', lineTensor(src, cropRect(l.xyxy, width, height)), [1, 3, REC_H, REC_W]);
    const out = await s.recognizer.run({ [s.recognizer.inputNames[0]]: tensor });
    const logits = out[s.recognizer.outputNames[0]];
    const [, seq, vocab] = logits.dims as number[];
    recognized.push({ ...l, text: decodeParseq(logits.data as Float32Array, seq, vocab, s.charList) });
    onProgress?.({ phase: 'recognize', ratio: (i + 1) / lines.length });
    await new Promise((r) => setTimeout(r, 0)); // let the page breathe between lines
  }
  return linesToNotes(recognized, width, height);
}
