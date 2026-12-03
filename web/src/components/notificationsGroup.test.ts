import { describe, expect, it } from 'vitest';

import type { Notification } from '@/storage/types';
import { groupNotifications } from './notificationGroups';

const n = (id: string, canvasId: string, userId: string, what: string, over: Partial<Notification> = {}) =>
  ({
    id,
    kind: 'activity',
    canvasId,
    canvasLabel: `L-${canvasId}`,
    userId,
    userName: `U-${userId}`,
    what,
    body: null,
    at: '2026-09-28T00:00:00.000Z',
    unread: false,
    ...over,
  }) as Notification;

describe('groupNotifications', () => {
  it('同じ写真・同じ人の動きを 1 行にまとめ、種類ごとに回数を数える', () => {
    const g = groupNotifications([
      n('1', 'c47', 'h', 'kao.edit', { unread: true }),
      n('2', 'c03', 'h', 'kao.edit'),
      n('3', 'c03', 'h', 'canvas.submit'),
      n('4', 'c03', 'h', 'kao.edit'),
      n('5', 'c09', 'h', 'kao.edit'),
      n('6', 'c09', 'h', 'kao.delete'),
    ]);
    expect(g.map((x) => x.canvasId)).toEqual(['c47', 'c03', 'c09']);
    expect(g[1].whats).toEqual([
      { what: 'kao.edit', n: 2 },
      { what: 'canvas.submit', n: 1 },
    ]);
    expect(g[0].unread).toBe(true);
    expect(g[1].unread).toBe(false);
  });

  it('人が違えば分ける。コメントの本文は 1 件ずつ残す', () => {
    const g = groupNotifications([
      n('1', 'c1', 'a', 'comment', { body: 'ここを見て' }),
      n('2', 'c1', 'b', 'kao.edit'),
      n('3', 'c1', 'a', 'comment', { body: '直しました' }),
    ]);
    expect(g).toHaveLength(2);
    expect(g[0].bodies).toEqual(['ここを見て', '直しました']);
    expect(g[0].whats).toEqual([{ what: 'comment', n: 2 }]);
  });
});
