import { describe, expect, it } from 'vitest';

import {
  clampAdjust,
  cssFilterOf,
  DEFAULT_IMAGE_ADJUST,
  isDefaultAdjust,
  loadImageAdjust,
} from './imageAdjustSettings';

describe('clampAdjust', () => {
  it('範囲内はそのまま通す', () => {
    expect(clampAdjust({ brightness: 120, contrast: 80, invert: true })).toEqual({
      brightness: 120,
      contrast: 80,
      invert: true,
    });
  });

  it('範囲外は丸める (壊れた localStorage の中身でも落ちない)', () => {
    expect(clampAdjust({ brightness: 9999, contrast: -50 })).toEqual({
      brightness: 200,
      contrast: 50,
      invert: false,
    });
  });

  it('数値でない・欠けている値は既定に倒す', () => {
    expect(clampAdjust({ brightness: 'x' as unknown as number })).toEqual({
      ...DEFAULT_IMAGE_ADJUST,
    });
    expect(clampAdjust({})).toEqual(DEFAULT_IMAGE_ADJUST);
  });
});

describe('cssFilterOf', () => {
  it('明るさとコントラストを CSS filter にする', () => {
    expect(cssFilterOf({ brightness: 120, contrast: 90, invert: false })).toBe(
      'brightness(120%) contrast(90%)',
    );
  });

  it('反転が on なら invert(1) を足す', () => {
    expect(cssFilterOf({ brightness: 100, contrast: 100, invert: true })).toBe(
      'brightness(100%) contrast(100%) invert(1)',
    );
  });
});

describe('isDefaultAdjust', () => {
  it('無調整だけ true', () => {
    expect(isDefaultAdjust(DEFAULT_IMAGE_ADJUST)).toBe(true);
    expect(isDefaultAdjust({ brightness: 101, contrast: 100, invert: false })).toBe(false);
    expect(isDefaultAdjust({ brightness: 100, contrast: 100, invert: true })).toBe(false);
  });
});

describe('loadImageAdjust', () => {
  it('window が無い環境 (vitest の node 環境) では既定値を返す', () => {
    expect(loadImageAdjust()).toEqual(DEFAULT_IMAGE_ADJUST);
  });
});
