import { describe, expect, it } from 'vitest';

import {
  DEFAULT_OCR_OPTIONS,
  cropRect,
  decodeParseq,
  linesToNotes,
  orderLines,
  parseCharset,
  selectLines,
  type LineDet,
} from './postprocess';

const det = (xyxy: [number, number, number, number], conf = 0.9, className = 'line_main'): LineDet => ({ xyxy, conf, className });

describe('parseCharset', () => {
  it('reads charset_train, with escapes and non-BMP characters', () => {
    const yaml = [
      '# @package _global_',
      'model:',
      '  charset_test: "ignored"',
      '  charset_train: "a\\\\b\\"c字𠮷"',
      '',
    ].join('\n');
    expect(parseCharset(yaml)).toEqual(['a', '\\', 'b', '"', 'c', '字', '𠮷']);
  });

  it('throws when the key is missing', () => {
    expect(() => parseCharset('model:\n  other: "x"\n')).toThrow(/charset_train/);
  });
});

describe('decodeParseq', () => {
  // vocab 8: 0 eos, 1..3 specials, token n -> charset[n-1] (so 4 -> charset[3])
  const charList = ['あ', 'い', 'う', 'え', 'お'];
  const oneHot = (tokens: number[], vocab = 8) => {
    const a = new Float32Array(tokens.length * vocab);
    tokens.forEach((t, i) => (a[i * vocab + t] = 5));
    return a;
  };

  it('maps tokens to the charset (token - 1) and stops at eos', () => {
    expect(decodeParseq(oneHot([4, 5, 0, 6]), 4, 8, charList)).toBe('えお');
  });

  it('skips special tokens and collapses consecutive repeats like the original', () => {
    expect(decodeParseq(oneHot([4, 4, 1, 5, 5, 5]), 6, 8, charList)).toBe('えお');
  });

  it('returns an empty string when the first token is eos', () => {
    expect(decodeParseq(oneHot([0, 4]), 2, 8, charList)).toBe('');
  });

  it('ignores ids beyond the charset instead of printing undefined', () => {
    expect(decodeParseq(oneHot([7]), 1, 8, charList)).toBe('');
  });
});

describe('selectLines', () => {
  it('keeps only text-line classes above the threshold', () => {
    const out = selectLines([
      det([0, 0, 10, 100], 0.9, 'line_main'),
      det([20, 0, 30, 100], 0.9, 'block_fig'),
      det([40, 0, 50, 100], 0.9, 'text_block'),
      det([60, 0, 70, 100], 0.1, 'line_main'),
      det([80, 0, 90, 100], 0.5, 'line_note_dummy'),
      det([100, 0, 110, 100], 0.6, 'line_caption'),
    ]);
    expect(out.map((l) => l.xyxy[0])).toEqual([0, 100]);
  });

  it('suppresses overlapping lines, keeping the higher score', () => {
    const out = selectLines([det([0, 0, 10, 100], 0.5), det([1, 0, 11, 100], 0.9), det([50, 0, 60, 100], 0.4)]);
    expect(out.map((l) => l.conf)).toEqual([0.9, 0.4]);
  });

  it('honours custom options', () => {
    const out = selectLines([det([0, 0, 10, 100], 0.9, 'block_fig')], { ...DEFAULT_OCR_OPTIONS, classes: ['block_fig'] });
    expect(out).toHaveLength(1);
  });
});

describe('orderLines', () => {
  it('vertical: right column first, top to bottom within a column', () => {
    const a = det([200, 0, 220, 90]); // right column, top
    const b = det([201, 100, 221, 190]); // right column, bottom
    const c = det([100, 0, 120, 190]); // middle column
    const d = det([0, 0, 20, 190]); // left column
    expect(orderLines([d, b, c, a], true)).toEqual([a, b, c, d]);
  });

  it('horizontal: top row first, left to right', () => {
    const a = det([0, 0, 90, 20]);
    const b = det([100, 1, 190, 21]);
    const c = det([0, 100, 190, 120]);
    expect(orderLines([c, b, a], false)).toEqual([a, b, c]);
  });

  it('does not mutate its input and handles empty input', () => {
    const input = [det([0, 0, 10, 10]), det([50, 0, 60, 10])];
    const copy = [...input];
    orderLines(input, true);
    expect(input).toEqual(copy);
    expect(orderLines([], true)).toEqual([]);
  });
});

describe('cropRect', () => {
  it('rounds and clamps to the image', () => {
    expect(cropRect([10.4, 20.6, 50.2, 80.9], 1000, 1000)).toEqual({ x: 10, y: 21, w: 40, h: 60 });
    expect(cropRect([-5, -5, 30, 30], 1000, 1000)).toEqual({ x: 0, y: 0, w: 35, h: 35 });
    expect(cropRect([990, 990, 1100, 1100], 1000, 1000)).toEqual({ x: 990, y: 990, w: 10, h: 10 });
  });

  it('never returns an empty rectangle', () => {
    expect(cropRect([10, 10, 10, 10], 100, 100)).toEqual({ x: 10, y: 10, w: 1, h: 1 });
    expect(cropRect([200, 200, 300, 300], 100, 100)).toEqual({ x: 99, y: 99, w: 1, h: 1 });
  });
});

describe('linesToNotes', () => {
  it('makes one OCR-tagged rect note per non-empty line', () => {
    const notes = linesToNotes(
      [
        { ...det([10.2, 20.7, 50.4, 400.1]), text: ' 春はあけぼの ' },
        { ...det([60, 20, 90, 400]), text: '   ' },
        { ...det([100, 20, 130, 400]), text: '夏は夜' },
      ],
      1000,
      1000,
    );
    expect(notes).toEqual([
      { shape: 'rect', b: [10, 21, 50, 400], body: '春はあけぼの', bodyFormat: 'plain', tags: ['OCR'], provenance: 'auto' },
      { shape: 'rect', b: [100, 20, 130, 400], body: '夏は夜', bodyFormat: 'plain', tags: ['OCR'], provenance: 'auto' },
    ]);
  });

  it('clamps to the image and drops degenerate boxes', () => {
    const notes = linesToNotes(
      [
        { ...det([-10, -10, 2000, 50]), text: 'a' },
        { ...det([1500, 0, 1600, 50]), text: 'outside' },
        { ...det([5, 5, 5, 50]), text: 'flat' },
      ],
      1000,
      1000,
    );
    expect(notes.map((n) => n.b)).toEqual([[0, 0, 1000, 50]]);
  });
});
