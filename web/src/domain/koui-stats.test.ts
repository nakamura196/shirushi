import { describe, expect, it } from 'vitest';

import { fixesTsv, monthly, ranking, streak, weekStart, weekly } from './koui-stats';
import type { KouiProgress } from '@/storage/types';

const d = (day: string, userId: string, checked: number, changed = 0) => ({ day, userId, checked, changed });

describe('koui-stats', () => {
  it('週は月曜から', () => {
    expect(weekStart('2026-11-05')).toBe('2026-11-02');
    expect(weekStart('2026-11-02')).toBe('2026-11-02');
    expect(weekStart('2026-11-01')).toBe('2026-10-26');
  });

  it('週・月ごとに足す', () => {
    const rows = [d('2026-11-05', 'a', 3, 1), d('2026-11-01', 'a', 2), d('2026-10-01', 'b', 4, 2)];
    const w = weekly(rows, '2026-11-05', 2);
    expect(w.map((b) => [b.key, b.checked, b.changed])).toEqual([
      ['2026-10-26', 2, 0],
      ['2026-11-02', 3, 1],
    ]);
    const m = monthly(rows, '2026-11-05', 2);
    expect(m.map((b) => [b.key, b.checked])).toEqual([
      ['2026-10', 4],
      ['2026-11', 5],
    ]);
  });

  it('順位は期間内の確かめた数、同数なら直した数', () => {
    const p: KouiProgress = {
      sources: [],
      nextCanvasId: null,
      active: [],
      daily: [d('2026-11-03', 'a', 5, 0), d('2026-11-04', 'b', 5, 2), d('2026-10-20', 'c', 99)],
      workers: [
        { userId: 'a', name: 'A', picture: null, checked: 5, changed: 0, lastAt: '' },
        { userId: 'b', name: 'B', picture: null, checked: 5, changed: 2, lastAt: '' },
      ],
    };
    expect(ranking(p, '2026-11-02').map((r) => r.userId)).toEqual(['b', 'a']);
  });

  it('続けた日数は今日が無ければ昨日から数える', () => {
    const rows = [d('2026-11-03', 'a', 1), d('2026-11-04', 'a', 1), d('2026-11-01', 'a', 1)];
    expect(streak(rows, 'a', '2026-11-05')).toBe(2);
    expect(streak(rows, 'a', '2026-11-04')).toBe(2);
    expect(streak(rows, 'b', '2026-11-04')).toBe(0);
  });

  it('直しの表の列: 頁・群・行・直す前・直した後・注 (消す行は直した後が空)', () => {
    const tsv = fixesTsv([
      { page: '123', group: '青表紙本', line: '❸', before: 'われ\tかの', after: '', updatedAt: '2026-11-04T10:00:00Z' },
    ]);
    const lines = tsv.trimEnd().split('\n');
    expect(lines[1]).toBe('# page\tgroup\tline\tbefore\tafter\tnote');
    expect(lines[2].split('\t')).toEqual(['123', '青表紙本', '❸', 'われ かの', '', 'Shirushi で紙面と照合 2026-11-04']);
  });
});
