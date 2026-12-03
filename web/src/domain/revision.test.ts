import { describe, expect, it } from 'vitest';

import { isStaleWrite } from './revision';

describe('isStaleWrite', () => {
  it('版が一致すれば通す', () => {
    expect(isStaleWrite(7, 7)).toBe(false);
  });

  it('版が食い違えば弾く (他の人がその間に直している)', () => {
    expect(isStaleWrite(7, 8)).toBe(true);
    // 進んでいる場合だけでなく、古い版を指定された場合も弾く
    expect(isStaleWrite(9, 8)).toBe(true);
  });

  it('送られてこなければ弾かない (CLI や既存の呼び出しを壊さない)', () => {
    expect(isStaleWrite(undefined, 3)).toBe(false);
    expect(isStaleWrite(null, 3)).toBe(false);
  });

  it('数値でない値は「送られてこなかった」と同じ扱い', () => {
    // 文字列の "3" を通してしまうと、型がゆるい呼び出し元で
    // 「送ったつもりが効いていない」より悪い「たまたま通る」が起きる。
    expect(isStaleWrite('3', 3)).toBe(false);
    expect(isStaleWrite(NaN, 3)).toBe(false);
    expect(isStaleWrite(Infinity, 3)).toBe(false);
    expect(isStaleWrite({}, 3)).toBe(false);
  });

  it('0 は正しく比べる (未指定と取り違えない)', () => {
    // 新規コマの revision は 0。falsy だからと弾き忘れると、
    // いちばん最初の 1 回だけ守られない。
    expect(isStaleWrite(0, 0)).toBe(false);
    expect(isStaleWrite(0, 1)).toBe(true);
  });
});
