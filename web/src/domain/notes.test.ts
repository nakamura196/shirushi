import { describe, expect, it } from 'vitest';

import {
  normalizeNoteGeometry,
  parseNoteMetadata,
  parseNotePoints,
  parseNoteTags,
  serializeNoteMetadata,
  serializeNoteTags,
} from './notes';

describe('normalizeNoteGeometry', () => {
  it('矩形はそのまま外接矩形になり、points は null', () => {
    expect(normalizeNoteGeometry({ shape: 'rect', b: [10, 20, 30, 40] })).toEqual({
      shape: 'rect', points: null, x1: 10, y1: 20, x2: 30, y2: 40,
    });
  });
  it('矩形が潰れている・非有限なら投げる', () => {
    expect(() => normalizeNoteGeometry({ shape: 'rect', b: [10, 20, 10, 40] })).toThrow();
    expect(() => normalizeNoteGeometry({ shape: 'rect', b: [10, 20, 5, 40] })).toThrow();
    expect(() => normalizeNoteGeometry({ shape: 'rect', b: [NaN, 0, 5, 5] })).toThrow();
    expect(() => normalizeNoteGeometry({ shape: 'rect' })).toThrow();
  });
  it('多角形は小数の点を保ち、外接矩形は最小を切り捨て・最大を切り上げ', () => {
    const g = normalizeNoteGeometry({ shape: 'polygon', points: [[10.5, 20.2], [10.5, 50.9], [40.1, 50.9], [40.1, 20.2]] });
    expect(g.points).toEqual([[10.5, 20.2], [10.5, 50.9], [40.1, 50.9], [40.1, 20.2]]);
    expect([g.x1, g.y1, g.x2, g.y2]).toEqual([10, 20, 41, 51]);
  });
  it('多角形は 3 点未満・非有限なら投げる', () => {
    expect(() => normalizeNoteGeometry({ shape: 'polygon', points: [[0, 0], [1, 1]] })).toThrow();
    expect(() => normalizeNoteGeometry({ shape: 'polygon', points: [[0, 0], [1, 1], [Infinity, 2]] })).toThrow();
  });
});

describe('metadata / tags / points の JSON', () => {
  it('往復できる。空は null', () => {
    const m = [{ label: '種別', value: '朱印' }];
    expect(parseNoteMetadata(serializeNoteMetadata(m))).toEqual(m);
    expect(serializeNoteMetadata([])).toBeNull();
    expect(parseNoteTags(serializeNoteTags(['OCR']))).toEqual(['OCR']);
    expect(serializeNoteTags([])).toBeNull();
  });
  it('壊れた JSON は空になる', () => {
    expect(parseNoteMetadata('{bad')).toEqual([]);
    expect(parseNoteMetadata('{"a":1}')).toEqual([]);
    expect(parseNoteMetadata(null)).toEqual([]);
    expect(parseNoteTags('nope')).toEqual([]);
    expect(parseNoteTags('[1,"a"]')).toEqual(['a']);
    expect(parseNotePoints('[[1,2],[3]]')).toBeNull();
    expect(parseNotePoints('[[1,2],[3,4],[5,6]]')).toEqual([[1, 2], [3, 4], [5, 6]]);
  });
});
