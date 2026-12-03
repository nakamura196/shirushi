/**
 * 領域の枠を人が確かめる順番 (2026-09-28)。
 *
 * **機械が「違う」と言った枠から見る。** 機械の意見 (`machine`) は判定ではなく材料で、
 * 人が見る順番を決めるために使う (storage/types.ts の MachineReview)。間違いの多そうな
 * 枠を先に出すと、注意が要る所に集中できる。同じ組の中は、写真の上から下、左から右。
 *
 * 一覧の並びと、Tab / Enter で次へ送る順番は、どちらもこの順にそろえる。
 * 一覧と送り順がずれると、「次」がどこへ飛ぶのか読めなくなる。
 */

import type { KaoAnnotation, Provenance } from '@/storage/types';

/** 人がまだ見ていない枠。機械が付けたか、取り込んだまま */
export function isUnchecked(p: Provenance): boolean {
  return p === 'auto' || p === 'imported';
}

function rank(k: KaoAnnotation): number {
  const v = k.machine?.verdict;
  return v === 'reject' ? 0 : v === 'uncertain' ? 1 : 2;
}

/** 並べ直した写しを返す (元の配列は変えない)。 */
export function reviewOrder(kaos: readonly KaoAnnotation[]): KaoAnnotation[] {
  return [...kaos].sort((a, b) => rank(a) - rank(b) || a.b[1] - b.b[1] || a.b[0] - b.b[0]);
}

/**
 * 今の枠の次 (dir = -1 なら前) にある、まだ見ていない枠。
 *
 * 今の枠そのものは状態に関わらず数えない — 確定した直後に呼ぶので、確定前の状態が
 * 残っていても同じ枠に留まらないようにする。末尾まで行ったら先頭へ回る。
 * まだ見ていない枠が 1 つも無ければ `null`。
 */
export function nextUnchecked(
  kaos: readonly KaoAnnotation[],
  currentId: string | null,
  dir: 1 | -1 = 1,
): KaoAnnotation | null {
  const order = reviewOrder(kaos);
  const n = order.length;
  if (n === 0) return null;
  const i = currentId ? order.findIndex((k) => k.id === currentId) : -1;
  const start = i < 0 ? (dir === 1 ? -1 : n) : i;
  for (let s = 1; s <= n; s++) {
    const k = order[(((start + dir * s) % n) + n) % n];
    if (k.id !== currentId && isUnchecked(k.provenance)) return k;
  }
  return null;
}
