import { describe, expect, it } from 'vitest';

import { PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, clampPanelWidth, parsePanelWidth, readPanelWidth } from './panelWidth';

describe('右の列の幅', () => {
  it('既定は従来の 320px (20rem) のまま', () => {
    expect(PANEL_DEFAULT).toBe(320);
  });

  it('覚えてあった幅 (px) を読み、範囲に収める', () => {
    expect(parsePanelWidth('400')).toBe(400);
    expect(parsePanelWidth('100')).toBe(PANEL_MIN);
    expect(parsePanelWidth('5000')).toBe(PANEL_MAX);
    expect(clampPanelWidth(333.6)).toBe(334);
  });

  it('以前の 3 段階の番号で覚えてあった値は幅に読み替える', () => {
    expect(parsePanelWidth('0')).toBe(320);
    expect(parsePanelWidth('1')).toBe(416);
    expect(parsePanelWidth('2')).toBe(544);
  });

  it('無い・壊れた値は既定に戻す', () => {
    for (const raw of [null, '', ' ', 'wide', 'NaN']) {
      expect(parsePanelWidth(raw)).toBe(PANEL_DEFAULT);
    }
  });

  it('保存先が使えない環境（サーバでの描画）でも既定で動く', () => {
    expect(readPanelWidth()).toBe(PANEL_DEFAULT);
  });
});
