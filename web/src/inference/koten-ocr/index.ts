/**
 * NDL Koten OCR as a registry runtime (`koten-ocr`). Self-contained: only depends on the
 * `NoteInput` type and the shared ort helpers, so it can later move to a shared package.
 */
export { runKotenOcr, loadKotenOcr, type KotenOcrProgress } from './adapter';
export {
  DEFAULT_OCR_OPTIONS,
  KOTEN_OCR_TAG,
  decodeParseq,
  linesToNotes,
  orderLines,
  parseCharset,
  selectLines,
  type OcrOptions,
} from './postprocess';

import type { NoteInput } from '@/domain/notes';

/**
 * ===== INTEGRATION POINT (single place) =====
 * Persisting OCR results as notes. The notes write API lives on the `anno-notes-editor` branch;
 * until it is merged this deliberately throws, so nothing silently drops results.
 * Wire it by replacing the body with a call to that API, e.g.
 *   await api.post(`/canvases/${canvasId}/notes`, { notes });   // shape to be confirmed there
 * Write only the notes returned by runKotenOcr (tag `OCR`); do not rewrite existing rows.
 */
export async function saveOcrNotes(canvasId: string, notes: NoteInput[]): Promise<void> {
  void canvasId;
  void notes;
  throw new Error('saveOcrNotes: notes write API is not wired yet (see integration point in koten-ocr/index.ts)');
}
