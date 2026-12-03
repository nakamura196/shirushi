import { describe, expect, it } from 'vitest';

import {
  CharAttrsError,
  deserializeCharAttrs,
  diffCharAttrs,
  mergeCharAttrs,
  normalizeCharAttrs,
  parseCharAttrsPatch,
  sameCharAttrs,
} from './charAttrs';
import { parseFields } from './fields';

const defs = parseFields({
  char: [
    { label: '区分', type: 'text', default: '単漢字' },
    { label: '語彙', type: 'text' },
    { label: '代表フラグ', type: 'flag' },
    { label: '備考', type: 'longtext' },
  ],
}).char;

describe('normalizeCharAttrs', () => {
  it('空・空白だけ・既定値と同じ値を落とす', () => {
    expect(normalizeCharAttrs({ 区分: '単漢字', 語彙: ' ', 備考: '' }, defs)).toBeNull();
  });
  it('前後の空白を削り、残りを返す', () => {
    expect(normalizeCharAttrs({ 区分: '熟語', 語彙: ' 御下文 ' }, defs)).toEqual({ 区分: '熟語', 語彙: '御下文' });
  });
  it('定義に無い項目は残す', () => {
    expect(normalizeCharAttrs({ 旧項目: 'x' }, defs)).toEqual({ 旧項目: 'x' });
  });
  it('null / undefined は null', () => {
    expect(normalizeCharAttrs(null, defs)).toBeNull();
    expect(normalizeCharAttrs(undefined, defs)).toBeNull();
  });
  it('定義が無くても動く（既定値の判定が無いだけ）', () => {
    expect(normalizeCharAttrs({ 区分: '単漢字' }, [])).toEqual({ 区分: '単漢字' });
  });
});

describe('mergeCharAttrs', () => {
  it('設定・上書き・削除', () => {
    const a = mergeCharAttrs(null, { 語彙: '御下文', 代表フラグ: '1' }, defs);
    expect(a).toEqual({ 語彙: '御下文', 代表フラグ: '1' });
    expect(mergeCharAttrs(a, { 語彙: '下文' }, defs)).toEqual({ 語彙: '下文', 代表フラグ: '1' });
    expect(mergeCharAttrs(a, { 語彙: null }, defs)).toEqual({ 代表フラグ: '1' });
    expect(mergeCharAttrs(a, { 語彙: '', 代表フラグ: null }, defs)).toBeNull();
  });
  it('既定値に戻すと項目ごと消える', () => {
    expect(mergeCharAttrs({ 区分: '熟語' }, { 区分: '単漢字' }, defs)).toBeNull();
  });
  it('触っていない項目（定義外を含む）は残る', () => {
    expect(mergeCharAttrs({ 旧: 'x', 語彙: 'a' }, { 語彙: null }, defs)).toEqual({ 旧: 'x' });
  });
  it('元の値を書き換えない', () => {
    const cur = { 語彙: 'a' };
    mergeCharAttrs(cur, { 語彙: 'b' }, defs);
    expect(cur).toEqual({ 語彙: 'a' });
  });
});

describe('sameCharAttrs / diffCharAttrs', () => {
  it('順序によらず同じ', () => {
    expect(sameCharAttrs({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameCharAttrs(null, null)).toBe(true);
    expect(sameCharAttrs(null, { a: '1' })).toBe(false);
    expect(sameCharAttrs({ a: '1' }, { a: '2' })).toBe(false);
  });
  it('from から to へ戻す変更を作る', () => {
    expect(diffCharAttrs({ a: '1', b: '2' }, { b: '3', c: '4' })).toEqual({ a: null, b: '3', c: '4' });
    expect(diffCharAttrs(null, null)).toEqual({});
  });
});

describe('parseCharAttrsPatch', () => {
  it('文字列と null を受ける', () => {
    expect(parseCharAttrsPatch({ 語彙: 'a', 備考: null }, defs)).toEqual({ 語彙: 'a', 備考: null });
  });
  it.each([
    ['配列', []],
    ['文字列', 'x'],
    ['数値の値', { a: 1 }],
    ['長すぎる値', { a: 'x'.repeat(2001) }],
    ['長すぎるキー', { ['k'.repeat(101)]: 'x' }],
    ['空のキー', { ' ': 'x' }],
    ['フラグに "1" 以外', { 代表フラグ: 'yes' }],
  ])('%s は拒否', (_n, v) => {
    expect(() => parseCharAttrsPatch(v, defs)).toThrow(CharAttrsError);
  });
  it('51 項目は拒否、50 項目は可', () => {
    const mk = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 'v']));
    expect(() => parseCharAttrsPatch(mk(51))).toThrow(CharAttrsError);
    expect(Object.keys(parseCharAttrsPatch(mk(50)))).toHaveLength(50);
  });
  it('フラグは "1" か空なら通る', () => {
    expect(parseCharAttrsPatch({ 代表フラグ: '1' }, defs)).toEqual({ 代表フラグ: '1' });
    expect(parseCharAttrsPatch({ 代表フラグ: '' }, defs)).toEqual({ 代表フラグ: '' });
  });
});

describe('deserializeCharAttrs', () => {
  it('読める JSON はそのまま、壊れていれば null', () => {
    expect(deserializeCharAttrs('{"a":"1"}')).toEqual({ a: '1' });
    expect(deserializeCharAttrs('{oops')).toBeNull();
    expect(deserializeCharAttrs('[1]')).toBeNull();
    expect(deserializeCharAttrs(null)).toBeNull();
    expect(deserializeCharAttrs('{"a":1,"b":"x"}')).toEqual({ b: 'x' });
    expect(deserializeCharAttrs('{}')).toBeNull();
  });
});
