/**
 * 履歴の表示の決まりごと (components/HistoryPanel.tsx)。画面の部品から切り離して
 * テストできるようにしてある (notificationGroups.ts と同じ理由)。
 */

import { workKindOf } from '@/domain/activity';
import type { ActivityEntry } from '@/storage/types';

/** 表示する文言。確かめただけの edit を「修正」と出さない (domain/activity.ts)。 */
export function kindLabel(e: ActivityEntry, kind: Record<string, string>): string {
  if (workKindOf(e.kind, e.before, e.after) === 'confirm') {
    const c = kind[`${e.kind.split('.')[0]}.confirm`];
    if (c) return c;
  }
  return kind[e.kind] ?? e.kind;
}

/** 写真を開き、枠・文字の記録ならそれを選んだ状態にする (?kao= / ?char=)。 */
export function canvasHref(e: ActivityEntry): string {
  const layer = e.kind.split('.')[0];
  const q =
    e.refId &&
    e.kind !== 'kao.delete' &&
    e.kind !== 'char.delete' &&
    (layer === 'kao' || layer === 'char')
      ? `?${layer}=${encodeURIComponent(e.refId)}`
      : '';
  return `/canvases/${e.canvasId}${q}`;
}

/**
 * 続いた同じ作業 (同じ人・同じ文言・同じコマ) を 1 つにまとめる。新しい順のまま。
 * 1 枚の写真で「確認」を 8 回押すと 8 行並び、ほかの動きが見えなくなるため。
 */
export function groupRuns(
  entries: ActivityEntry[],
  kind: Record<string, string>
): { first: ActivityEntry; label: string; n: number }[] {
  const out: { first: ActivityEntry; label: string; n: number }[] = [];
  for (const e of entries) {
    const label = kindLabel(e, kind);
    const last = out[out.length - 1];
    if (
      last &&
      last.first.userId === e.userId &&
      last.label === label &&
      last.first.canvasId === e.canvasId
    ) {
      last.n += 1;
    } else {
      out.push({ first: e, label, n: 1 });
    }
  }
  return out;
}
