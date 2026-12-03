import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ConfirmSlot } from './ConfirmSlot';

const labels = {
  confirmBox: '正しい',
  confirmBoxHint: 'この枠を「人が確認済み」にします。',
  confirmedBox: '確認済み',
  confirmedBoxHint: '位置や種類は直せます。',
};
const render = (confirmed: boolean, readOnly = false) =>
  renderToStaticMarkup(createElement(ConfirmSlot, { confirmed, readOnly, onConfirm: () => {}, labels }));

// 2026-09-28 の指摘: 確認済みの枠ではボタンごと消え、下の却下ボタンが上にずれていた。
describe('ConfirmSlot（選んだ枠の「正しい」の場所）', () => {
  it('未確認の枠では「正しい」ボタンを出す', () => {
    const html = render(false);
    expect(html).toContain('<button');
    expect(html).toContain('正しい');
    expect(html).not.toContain('確認済み</span>');
  });

  it('確認済みの枠でも場所を空けず、押せない「確認済み」の表示を出す', () => {
    const html = render(true);
    expect(html).not.toContain('<button');
    expect(html).toContain('✓ 確認済み');
    // 確認済みでも直せることを書き添える
    expect(html).toContain('位置や種類は直せます。');
  });

  it('どちらの状態でも、同じ枠組み（外側と、高さを固定した説明の欄）で出す', () => {
    const shape = (html: string) =>
      [...html.matchAll(/<(div|p)[^>]*class="([^"]*)"/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(shape(render(true))).toEqual(shape(render(false)));
    expect(render(true)).toMatch(/<p class="[^"]*min-h-8/);
  });

  it('見るだけの権限では何も出さない', () => {
    expect(render(false, true)).toBe('');
    expect(render(true, true)).toBe('');
  });
});
