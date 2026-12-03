import { describe, expect, it } from 'vitest';

import type { KouiPageProgress, KouiProgress } from '@/storage/types';
import { hideKouiPageNames, hideKouiProgressNames, hideUserNames } from './worker-names';

const claim = { canvasId: 'c', userId: 'u', name: '山田 花子', picture: 'https://x.invalid/a.png', claimedAt: 't' };
const progress = {
  sources: [],
  daily: [],
  nextCanvasId: null,
  workers: [{ userId: 'u', name: '山田 花子', picture: 'https://x.invalid/a.png', checked: 1, changed: 0, lastAt: 't' }],
  active: [claim],
} as KouiProgress;
const page = { canvasId: 'c', label: '1', imageUrl: '', thumbUrl: null, rows: 1, checked: 0, changed: 0, claim } as KouiPageProgress;

describe('作業者の名前を伏せる', () => {
  it('行の名前を消し、ほかの項目は残す', () => {
    expect(hideUserNames([{ userName: '山田 花子', body: 'x' }], false)).toEqual([{ userName: '', body: 'x' }]);
  });

  it('見てよい人には何も変えない', () => {
    const rows = [{ userName: '山田 花子' }];
    expect(hideUserNames(rows, true)).toBe(rows);
    expect(hideKouiProgressNames(progress, true)).toBe(progress);
    expect(hideKouiPageNames([page], true)[0]).toBe(page);
  });

  it('校異の進み具合と札から、名前と顔写真を消す', () => {
    const text = JSON.stringify([hideKouiProgressNames(progress, false), hideKouiPageNames([page], false)]);
    expect(text).not.toContain('山田');
    expect(text).not.toContain('a.png');
  });

  it('札の無い頁はそのまま', () => {
    const empty = { ...page, claim: null };
    expect(hideKouiPageNames([empty], false)[0]).toBe(empty);
  });
});
