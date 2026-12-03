import { describe, expect, it } from 'vitest';

import { workKindOf } from './activity';

const box = [10, 20, 30, 40];

describe('workKindOf', () => {
  it('位置も種類も変えずに fixed にしたものは「確認」', () => {
    expect(
      workKindOf('kao.edit', { b: box, p: 'column', st: 'imported' }, { b: box, p: 'column', st: 'fixed' }),
    ).toBe('confirm');
  });

  it('位置を変えたものは「修正」', () => {
    expect(
      workKindOf('kao.edit', { b: box, p: 'column', st: 'imported' }, { b: [11, 20, 30, 40], p: 'column', st: 'fixed' }),
    ).toBe('fix');
  });

  it('種類を変えたものは「修正」', () => {
    expect(
      workKindOf('kao.edit', { b: box, p: 'column', st: 'imported' }, { b: box, p: 'dome', st: 'fixed' }),
    ).toBe('fix');
  });

  it('確認済みの枠を直したものは「修正」', () => {
    expect(workKindOf('kao.edit', { b: box, p: 'column', st: 'fixed' }, { b: box, p: 'column', st: 'fixed' })).toBe(
      'fix',
    );
  });

  it('文字の読みを変えて確定したものは「修正」、読みを変えずに確定したものは「確認」', () => {
    expect(workKindOf('char.edit', { b: box, t: '日', st: 'auto' }, { b: box, t: '月', st: 'fixed' })).toBe('fix');
    expect(workKindOf('char.edit', { b: box, t: '日', st: 'auto' }, { b: box, t: '日', st: 'fixed' })).toBe(
      'confirm',
    );
  });

  it('却下・追加', () => {
    expect(workKindOf('kao.reject', { st: 'imported' }, { st: 'rejected' })).toBe('reject');
    expect(workKindOf('kao.add', null, { b: box })).toBe('add');
    expect(workKindOf('char.add', null, { b: box })).toBe('add');
  });

  it('取り込み・承認などは人の作業に数えない', () => {
    expect(workKindOf('canvas.import', null, null)).toBeNull();
    expect(workKindOf('canvas.approve', null, null)).toBeNull();
  });
});
