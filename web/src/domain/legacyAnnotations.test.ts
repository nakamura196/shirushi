import { describe, expect, it } from 'vitest';

import { filterItemsByTag, legacyUserId, matchesTagFilter, parseTagFilter, rectSvg, summarize, type LegacyItem } from './legacyAnnotations';

describe('tag filter (anno grammar)', () => {
  it('parses include / exclude', () => {
    expect(parseTagFilter('OCR')).toEqual({ include: ['OCR'], exclude: [] });
    expect(parseTagFilter('A, -B')).toEqual({ include: ['A'], exclude: ['B'] });
    expect(parseTagFilter('')).toBeNull();
    expect(parseTagFilter('-')).toBeNull();
  });
  it('include is OR, exclude wins', () => {
    const f = parseTagFilter('A,B,-C')!;
    expect(matchesTagFilter(['A'], f)).toBe(true);
    expect(matchesTagFilter(['B', 'C'], f)).toBe(false);
    expect(matchesTagFilter([], f)).toBe(false);
    expect(matchesTagFilter(undefined, parseTagFilter('-OCR')!)).toBe(true);
  });
  it('filterItemsByTag passes everything through when no filter', () => {
    const items = [{ tags: ['x'] }] as unknown as LegacyItem[];
    expect(filterItemsByTag(items, null)).toBe(items);
  });
});

describe('rectSvg', () => {
  it('matches anno xywhToSvgPath for xywh=1,2,3,4', () => {
    expect(rectSvg(1, 2, 3, 4)).toBe(
      `<svg xmlns='http://www.w3.org/2000/svg'><path xmlns="http://www.w3.org/2000/svg" d="M 1.00000,6.00000 L 1.00000,2.00000 L 4.00000,2.00000 L 4.00000,6.00000 Z"></svg>`,
    );
  });
});

describe('legacyUserId / summarize', () => {
  it('returns the Firebase uid for migrated users, else the Studio id', () => {
    expect(legacyUserId({ id: 'u1', googleSub: 'firebase:abc' })).toBe('abc');
    expect(legacyUserId({ id: 'u1', googleSub: '1234' })).toBe('u1');
  });
  it('summarize sorts the biggest manifest first', () => {
    const it = (m: string, c: string) => ({ manifestId: m, canvasId: c }) as LegacyItem;
    expect(summarize([it('a', '1'), it('b', '1'), it('b', '2'), it('b', '2')]).map((s) => [s.manifestId, s.total])).toEqual([['b', 3], ['a', 1]]);
  });
});
