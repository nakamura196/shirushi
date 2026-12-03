import type { Notification } from '@/storage/types';

/** 1 つの写真に 1 人がした動きのまとまり。 */
export interface NotificationGroup {
  key: string;
  canvasId: string;
  canvasLabel: string;
  userName: string;
  /** 動きの種類と回数。最初に出てきた順 (= 新しい順) */
  whats: { what: string; n: number }[];
  /** コメント本文。まとめても本文は 1 件ずつ読めるよう残す */
  bodies: string[];
  unread: boolean;
}

/**
 * 同じ写真・同じ人の通知を 1 行にまとめる (2026-09-28)。
 *
 * 1 枚の写真で枠を 3 つ直すと通知が 3 行並び、同じ「0097-03 · 編集」が続いて
 * 何が起きたのか読み取りにくかった。まとめた行は、いちばん新しい動きの位置に出す。
 */
export function groupNotifications(items: readonly Notification[]): NotificationGroup[] {
  const out: NotificationGroup[] = [];
  const byKey = new Map<string, NotificationGroup>();
  for (const n of items) {
    const key = `${n.canvasId}\u0000${n.userId}`;
    let g = byKey.get(key);
    if (!g) {
      g = { key, canvasId: n.canvasId, canvasLabel: n.canvasLabel, userName: n.userName, whats: [], bodies: [], unread: false };
      byKey.set(key, g);
      out.push(g);
    }
    const w = g.whats.find((x) => x.what === n.what);
    if (w) w.n++;
    else g.whats.push({ what: n.what, n: 1 });
    if (n.body) g.bodies.push(n.body);
    if (n.unread) g.unread = true;
  }
  return out;
}
