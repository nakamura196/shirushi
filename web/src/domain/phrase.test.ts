import { describe, expect, it } from 'vitest';

import { findPhrase, type PhraseChar } from './phrase';

/** 読み順に並んだ 1 行 1 文字を作る。矩形は縦書き 1 行のつもりで縦に積む。 */
function chars(s: string, opts: { from?: number } = {}): PhraseChar[] {
  const from = opts.from ?? 0;
  return [...s].map((ch, i) => ({
    id: `c${from + i}`,
    text: ch === '_' ? '' : ch, // '_' = まだ読めていない文字
    b: [100, 100 + i * 50, 140, 140 + i * 50],
    readingOrder: from + i,
  }));
}

describe('findPhrase', () => {
  it('読み順に連続する文字列を拾い、一致した文字の id を返す', () => {
    const hits = findPhrase(chars('右近衛大将殿'), '近衛');
    expect(hits).toHaveLength(1);
    expect(hits[0].charIds).toEqual(['c1', 'c2']);
    expect(hits[0].match).toBe('近衛');
  });

  it('同じコマ内の複数箇所をすべて返す', () => {
    expect(findPhrase(chars('候之間候之処'), '候').map((h) => h.charIds[0])).toEqual(['c0', 'c3']);
  });

  it('入力順が読み順とずれていても、読み順に並べ直してから照合する', () => {
    const shuffled = [...chars('近衛')].reverse();
    expect(findPhrase(shuffled, '近衛')).toHaveLength(1);
  });

  it('未読の文字を挟んだ並びは語として拾わない', () => {
    // 「近」と「衛」の間に読めていない文字がある = 「近衛」ではない
    expect(findPhrase(chars('近_衛'), '近衛')).toEqual([]);
  });

  it('読み順に欠番があっても並びが保たれていれば拾う (削除された文字がある場合)', () => {
    const c = chars('近衛');
    c[1].readingOrder = 7; // 間の文字を消した後を模す
    expect(findPhrase(c, '近衛')).toHaveLength(1);
  });

  it('前後の文脈を返し、未読の文字で途切れる', () => {
    const hit = findPhrase(chars('謹上_右近衛大将殿'), '近衛')[0];
    expect(hit.before).toBe('右');
    expect(hit.after).toBe('大将殿');
  });

  it('矩形は一致した文字全体を囲む', () => {
    const hit = findPhrase(chars('右近衛大'), '近衛')[0];
    expect(hit.boxes).toHaveLength(2);
    expect(hit.b).toEqual([100, 150, 140, 240]);
  });

  it('1 行に複数コードポイントが入っていても位置を取り違えない', () => {
    const c: PhraseChar[] = [
      { id: 'a', text: '大', b: [0, 0, 10, 10], readingOrder: 0 },
      { id: 'b', text: 'こと', b: [0, 10, 10, 20], readingOrder: 1 }, // 合字などで 2 文字入る
      { id: 'c', text: 'く', b: [0, 20, 10, 30], readingOrder: 2 },
    ];
    const hit = findPhrase(c, 'ことく')[0];
    expect(hit.charIds).toEqual(['b', 'c']);
  });

  it('空の検索語は何も返さない', () => {
    expect(findPhrase(chars('候之間'), '')).toEqual([]);
  });

  it('max で件数を打ち切る', () => {
    expect(findPhrase(chars('候候候候候'), '候', { max: 2 })).toHaveLength(2);
  });
});
