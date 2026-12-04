/**
 * What the koui review screen saves when a row is marked "correct" or undone.
 *
 * A row's `text` is not always the imported reading (`autoText`): a machine pass may have
 * rewritten it before anyone looked (the bulk mark-position fix of 2026-11-14 changed `text`
 * and kept `autoText`). The reviewer sees `text`, so "correct" must save `text`.
 * Until 2026-11-30 it saved `autoText`, which silently undid the machine fix on 51 rows.
 *
 * `shownText` (migration 0040) is the reading the reviewer was shown before anyone checked it,
 * when a machine pass changed `text` after import. The baseline for "changed" and for undo is
 * `shownText ?? autoText ?? text`; `autoText` itself stays the imported reading for research.
 */

import type { Provenance } from '@/storage/types';

export interface CheckRow {
  text: string;
  autoText: string;
  provenance: Provenance;
  /** The reading before this screen's first save: `text` if the row was unchecked when loaded. */
  baseText: string;
  baseProvenance: Provenance;
}

/** The save for "correct", or null when the row is already checked (nothing to save). */
export function checkSave(r: CheckRow): { t: string } | null {
  if (r.provenance === 'fixed') return null;
  return { t: r.text };
}

/** The save for "undo": back to the reading and provenance the row had before it was checked. */
export function undoSave(r: CheckRow): { t: string; st: Provenance } {
  return { t: r.baseText, st: r.baseProvenance };
}

/** Starting values of baseText / baseProvenance for a row as loaded from the server. */
export function baseOf(c: {
  text: string;
  autoText?: string | null;
  shownText?: string | null;
  provenance: Provenance;
}): {
  baseText: string;
  baseProvenance: Provenance;
} {
  // A row already checked when loaded: its unchecked reading is not known here, so fall back to
  // what the reviewer was shown (shownText), else the imported one (same as before 2026-11-30).
  if (c.provenance === 'fixed')
    return { baseText: c.shownText ?? c.autoText ?? c.text, baseProvenance: 'imported' };
  return { baseText: c.text, baseProvenance: c.provenance };
}
