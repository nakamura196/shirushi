import { describe, expect, it } from 'vitest';

import { UNREAD_MARK, charsToText, isTextStale, type TextChar } from './text';

/** 読み順に並んだ 1 行 1 文字。'_' はまだ読めていない文字 (text = '')。 */
function chars(s: string, opts: { from?: number } = {}): TextChar[] {
  const from = opts.from ?? 0;
  return [...s].map((ch, i) => ({
    text: ch === '_' ? '' : ch,
    readingOrder: from + i,
  }));
}

describe('charsToText', () => {
  it('読み順に連結する', () => {
    expect(charsToText(chars('右近衛大将殿')).body).toBe('右近衛大将殿');
  });

  it('入力順が読み順とずれていても並べ直してから連結する', () => {
    const shuffled = [...chars('近衛')].reverse();
    expect(charsToText(shuffled).body).toBe('近衛');
  });

  it('読み順に欠番があっても並びだけを見る (文字を消した後)', () => {
    const c = chars('近衛');
    c[1].readingOrder = 7; // 間の文字を消した後を模す
    expect(charsToText(c).body).toBe('近衛');
  });

  it('未読の文字は落とさず印を置き、数を返す', () => {
    const d = charsToText(chars('近_衛'));
    expect(d.body).toBe(`近${UNREAD_MARK}衛`);
    expect(d.nChars).toBe(3);
    expect(d.nUnread).toBe(1);
  });

  it('未読の印は差し替えられる (記法が決まったら変える前提)', () => {
    expect(charsToText(chars('近_衛'), { unread: '■' }).body).toBe('近■衛');
  });

  it('**改行を入れない。** 行構造は chars が持っていないため', () => {
    expect(charsToText(chars('一二三四五')).body).not.toContain('\n');
  });

  it('文字が無ければ空になる', () => {
    expect(charsToText([])).toEqual({ body: '', nChars: 0, nUnread: 0 });
  });

  it('1 行が複数コードポイントでもそのまま連結する (合字・未分割の読み)', () => {
    expect(charsToText([{ text: 'ヿ', readingOrder: 0 }, { text: 'こと', readingOrder: 1 }]).body).toBe(
      'ヿこと',
    );
  });
});

describe('isTextStale', () => {
  it('生成した時点より char 層が進んでいれば古い', () => {
    expect(isTextStale({ charRevision: 3 }, 4)).toBe(true);
  });

  it('同じ版なら古くない', () => {
    expect(isTextStale({ charRevision: 3 }, 3)).toBe(false);
  });

  it('人が最初から書いた本文 (charRevision = null) は古くならない', () => {
    // char 層と一致していないのが当たり前なので、警告にすると無視されるようになる
    expect(isTextStale({ charRevision: null }, 99)).toBe(false);
  });

  it('本文がまだ無ければ古くない', () => {
    expect(isTextStale(null, 99)).toBe(false);
  });
});
