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
