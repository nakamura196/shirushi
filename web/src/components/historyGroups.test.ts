import { describe, expect, it } from 'vitest';

import { groupRuns } from './historyGroups';
import type { ActivityEntry } from '@/storage/types';

const box = [1, 2, 3, 4];
const e = (id: number, userId: string, canvasId: string, kind: ActivityEntry['kind'], confirm = false): ActivityEntry => ({
  id,
  projectId: 'p',
  canvasId,
  userId,
  userName: userId,
  kind,
  refId: null,
  before: confirm ? { b: box, p: 'column', st: 'imported' } : { b: box, p: 'column', st: 'imported' },
  after: confirm ? { b: box, p: 'column', st: 'fixed' } : { b: [0, 2, 3, 4], p: 'column', st: 'fixed' },
  at: '2026-09-29T00:00:00.000Z',
});
const kind = { 'kao.edit': '修正', 'kao.confirm': '確認', 'kao.reject': '却下' };

describe('groupRuns', () => {
  it('続いた同じ作業をまとめ、人・コマ・文言が変われば分ける', () => {
    const runs = groupRuns(
      [
        e(9, 'h', 'c1', 'kao.edit', true),
        e(8, 'h', 'c1', 'kao.edit', true),
        e(7, 'h', 'c1', 'kao.edit', false), // 修正 → 別の行
        e(6, 'h', 'c2', 'kao.edit', true), // 別のコマ
        e(5, 'n', 'c2', 'kao.edit', true), // 別の人
        e(4, 'h', 'c1', 'kao.edit', true), // 離れていればまとめない
      ],
      kind,
    );
    expect(runs.map((r) => [r.first.id, r.label, r.n])).toEqual([
      [9, '確認', 2],
      [7, '修正', 1],
      [6, '確認', 1],
      [5, '確認', 1],
      [4, '確認', 1],
    ]);
  });
});
