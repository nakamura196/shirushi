import { describe, expect, it } from 'vitest';

import { normalizeDetectors, parseStoredDetectors } from './detectors';

describe('parseStoredDetectors (back-compat)', () => {
  it('reads the old {char, region} value and fills note = null', () => {
    expect(parseStoredDetectors('{"char":"komonjo","region":"face"}')).toEqual({
      char: 'komonjo',
      region: 'face',
      note: null,
    });
  });

  it('reads the new three-layer value', () => {
    expect(parseStoredDetectors('{"char":null,"region":null,"note":"koten-ocr"}')).toEqual({
      char: null,
      region: null,
      note: 'koten-ocr',
    });
  });

  it('treats unset, empty, blank and broken values as not set', () => {
    expect(parseStoredDetectors(null)).toBeNull();
    expect(parseStoredDetectors(undefined)).toBeNull();
    expect(parseStoredDetectors('')).toBeNull();
    expect(parseStoredDetectors('not json')).toBeNull();
    expect(parseStoredDetectors('[]')).toBeNull();
    expect(parseStoredDetectors('{"char":"","region":"  "}')).toBeNull();
    expect(parseStoredDetectors('{"char":1,"note":{}}')).toBeNull();
  });

  it('trims ids and ignores unknown keys', () => {
    expect(normalizeDetectors({ char: ' komonjo ', extra: 'x' })).toEqual({ char: 'komonjo', region: null, note: null });
  });
});
