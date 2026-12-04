import { describe, expect, it } from 'vitest';

import { baseOf, checkSave, undoSave } from './koui-check';

// A row the 2026-11-14 bulk fix rewrote: text moved the mark, autoText kept the imported reading.
const machineFixed = {
  text: 'けれと—けれ｜は（と）肖',
  autoText: 'けれと—けれは｜（と）肖',
  provenance: 'imported' as const,
};

describe('checkSave', () => {
  it('saves the reading on screen, not the imported one', () => {
    const r = { ...machineFixed, ...baseOf(machineFixed) };
    expect(checkSave(r)).toEqual({ t: 'けれと—けれ｜は（と）肖' });
  });

  it('saves nothing for a row already checked, so a person’s fix is never put back', () => {
    const fixedByPerson = {
      text: 'かくて—かく○て陽',
      autoText: 'かくて—かくて○陽',
      provenance: 'fixed' as const,
    };
    expect(checkSave({ ...fixedByPerson, ...baseOf(fixedByPerson) })).toBeNull();
  });
});

describe('undoSave', () => {
  it('goes back to the reading the row had before it was checked', () => {
    const r = { ...machineFixed, ...baseOf(machineFixed) };
    const checked = { ...r, provenance: 'fixed' as const };
    expect(undoSave(checked)).toEqual({ t: 'けれと—けれ｜は（と）肖', st: 'imported' });
  });

  it('falls back to the imported reading for a row that was already checked when loaded', () => {
    const c = {
      text: 'かくて—かく○て陽',
      autoText: 'かくて—かくて○陽',
      provenance: 'fixed' as const,
    };
    expect(undoSave({ ...c, ...baseOf(c) })).toEqual({ t: 'かくて—かくて○陽', st: 'imported' });
  });
});

describe('shownText (migration 0040)', () => {
  // auto_text = imported reading A, shown_text = what the reviewer saw (B), text = B.
  const bulk = { text: 'B', autoText: 'A', shownText: 'B', provenance: 'fixed' as const };

  it('undo of a row loaded as checked goes back to what the reviewer was shown', () => {
    expect(baseOf(bulk)).toEqual({ baseText: 'B', baseProvenance: 'imported' });
  });

  it('without shownText the baseline is still the imported reading', () => {
    expect(baseOf({ text: 'B', autoText: 'A', provenance: 'fixed' })).toEqual({
      baseText: 'A',
      baseProvenance: 'imported',
    });
  });

  it('an unchecked row keeps its current text as the baseline', () => {
    expect(baseOf({ ...bulk, provenance: 'imported' })).toEqual({ baseText: 'B', baseProvenance: 'imported' });
  });
});
