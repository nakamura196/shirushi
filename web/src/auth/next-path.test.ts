import { describe, expect, it } from 'vitest';

import { safeNext } from './next-path';

describe('ログイン後の戻り先', () => {
  it('自サイト内のパスだけ通す', () => {
    expect(safeNext('/projects/abc')).toBe('/projects/abc');
    expect(safeNext('//evil.example/')).toBe('/projects'); // 別サイトへ飛ばす書き方
    expect(safeNext('https://evil.example/')).toBe('/projects');
    expect(safeNext(undefined)).toBe('/projects');
  });
});
