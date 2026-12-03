/**
 * 書誌メタデータの形の規則。
 *
 * 要は merge の振る舞い。取り込みは「同じファイルを何度も流す」「IIIF から入れた後で
 * 人が項目を足す」運用になるので、**送っていない項目を消さない**・**再実行で並びが揺れない**
 * の 2 つが崩れると、人が足した情報が黙って消える。
 */

import { describe, expect, it } from 'vitest';

import {
  applyMetadata,
  deserializeMetadata,
  MetadataError,
  mergeMetadata,
  parseMetadata,
  parseMode,
  serializeMetadata,
} from './metadata';

const m = (entries: [string, string][], links: [string, string][] = []) => ({
  metadata: entries.map(([label, value]) => ({ label, value })),
  links: links.map(([label, url]) => ({ label, url })),
});

describe('parseMetadata', () => {
  it('前後の空白を落とし、数値は文字列にする', () => {
    expect(parseMetadata({ metadata: [{ label: ' 年代 ', value: 1333 }] })).toEqual(m([['年代', '1333']]));
  });

  it('空の値は捨てる (merge では「消す」の意味で残す)', () => {
    const input = { metadata: [{ label: '備考', value: '' }] };
    expect(parseMetadata(input).metadata).toEqual([]);
    expect(parseMetadata(input, 'x', { allowEmptyValues: true }).metadata).toEqual([{ label: '備考', value: '' }]);
  });

  it('項目名が無ければ誤り', () => {
    expect(() => parseMetadata({ metadata: [{ value: 'x' }] })).toThrow(MetadataError);
  });

  it('リンクは http(s) だけ (javascript: を画面のリンクにしない)', () => {
    expect(() => parseMetadata({ links: [{ label: 'x', url: 'javascript:alert(1)' }] })).toThrow(MetadataError);
    expect(parseMetadata({ links: [{ url: 'https://example.invalid/a' }] }).links).toEqual([
      { label: 'https://example.invalid/a', url: 'https://example.invalid/a' },
    ]);
  });

  it('件数の上限を超えたら誤り', () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ label: `k${i}`, value: 'v' }));
    expect(() => parseMetadata({ metadata: many })).toThrow(MetadataError);
  });
});

describe('mergeMetadata', () => {
  it('送った項目名だけ差し替え、他は残す', () => {
    const base = m([['請求番号', 'A-1'], ['年代', '元弘3年'], ['備考', '虫損']]);
    const out = mergeMetadata(base, m([['年代', '元弘三年']]));
    expect(out).toEqual(m([['請求番号', 'A-1'], ['年代', '元弘三年'], ['備考', '虫損']]));
  });

  it('再実行しても並びが変わらない', () => {
    const base = m([['請求番号', 'A-1'], ['年代', '元弘3年']]);
    const patch = m([['年代', '元弘三年'], ['所蔵', '称名寺']]);
    const once = mergeMetadata(base, patch);
    expect(mergeMetadata(once, patch)).toEqual(once);
  });

  it('繰り返しの項目名はまとめて差し替える', () => {
    const base = m([['作者', '甲'], ['作者', '乙'], ['年代', 'x']]);
    expect(mergeMetadata(base, m([['作者', '丙']]))).toEqual(m([['作者', '丙'], ['年代', 'x']]));
  });

  it('空の値はその項目を消す', () => {
    expect(mergeMetadata(m([['備考', '虫損'], ['年代', 'x']]), m([['備考', '']]))).toEqual(m([['年代', 'x']]));
  });

  it('リンクは URL で同一視し、名前は送った方を採る', () => {
    const base = m([], [['旧名', 'https://a.invalid/'], ['B', 'https://b.invalid/']]);
    const out = mergeMetadata(base, m([], [['新名', 'https://a.invalid/'], ['C', 'https://c.invalid/']]));
    expect(out.links).toEqual([
      { label: '新名', url: 'https://a.invalid/' },
      { label: 'B', url: 'https://b.invalid/' },
      { label: 'C', url: 'https://c.invalid/' },
    ]);
  });
});

describe('replace と保存形', () => {
  it('replace は送ったものだけにする', () => {
    expect(applyMetadata(m([['a', '1']]), m([['b', '2']]), 'replace')).toEqual(m([['b', '2']]));
  });

  it('空なら null で保存し、壊れた値は空として読む', () => {
    expect(serializeMetadata(m([]))).toBeNull();
    expect(deserializeMetadata('{壊れている')).toEqual(m([]));
    const s = serializeMetadata(m([['a', '1']], [['x', 'https://x.invalid/']]));
    expect(deserializeMetadata(s)).toEqual(m([['a', '1']], [['x', 'https://x.invalid/']]));
  });

  it('大きすぎる値は保存しない', () => {
    const big = m(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'あ'.repeat(4000)] as [string, string]));
    expect(() => serializeMetadata(big)).toThrow(MetadataError);
  });

  it('mode は merge が既定', () => {
    expect(parseMode(undefined)).toBe('merge');
    expect(parseMode('replace')).toBe('replace');
    expect(() => parseMode('append')).toThrow(MetadataError);
  });
});
