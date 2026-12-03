import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CheckBar } from './CheckBar';

const labels = { checked: '人が確かめた枠', fixed: '確認済み', rejected: '却下', unchecked: '未確認' };
const render = (total: number, fixed: number, rejected: number) =>
  renderToStaticMarkup(createElement(CheckBar, { counts: { total, fixed, rejected }, labels }));

describe('CheckBar（枠の点検の帯）', () => {
  it('確認済みと却下を「人が見た」として数え、内訳と残りを出す', () => {
    const text = render(10, 3, 1).replace(/<[^>]+>/g, '');
    expect(text).toBe('人が確かめた枠 4/10 (40%) · 確認済み 3 · 却下 1 · 未確認 6');
  });

  it('率は切り捨てる（全部終わるまで 100% と出さない）', () => {
    expect(render(1000, 999, 0)).toContain('(99%)');
    expect(render(3, 2, 1)).toContain('(100%)');
  });

  it('枠が無ければ何も出さない', () => {
    expect(render(0, 0, 0)).toBe('');
  });
});
