/**
 * 枠の点検の進み具合を 1 本の帯で見せる。承認の帯 (ApprovalBar) と並べて使う。
 *
 * 承認は画像 1 枚ごとの印なので、枠を 1 つずつ確かめる作業がどこまで進んだかは
 * 承認の帯からは分からない (2026-09-28)。**分母はすべての枠**（却下も含む）で、
 * 確認済み・却下の両方を「人が見た」として数える。
 *
 * サーバ側で描ける (状態を持たない) ので client component にしない。
 */

import type { CheckCounts } from '@/storage/types';

export interface CheckBarLabels {
  checked: string;
  fixed: string;
  rejected: string;
  unchecked: string;
}

export function CheckBar({ counts, labels }: { counts: CheckCounts; labels: CheckBarLabels }) {
  const { total, fixed, rejected } = counts;
  if (total <= 0) return null;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const checked = fixed + rejected;
  const rest = Math.max(0, total - checked);
  const rate = Math.floor((checked / total) * 100);

  return (
    <div>
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800"
        role="img"
        aria-label={`${labels.checked} ${checked} / ${total}`}
      >
        <span className="bg-sky-600" style={{ width: pct(fixed) }} />
        <span className="bg-neutral-400" style={{ width: pct(rejected) }} />
      </div>
      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
        {labels.checked} {checked}/{total} ({rate}%)
        {` · ${labels.fixed} ${fixed}`}
        {rejected > 0 && ` · ${labels.rejected} ${rejected}`}
        {rest > 0 && ` · ${labels.unchecked} ${rest}`}
      </p>
    </div>
  );
}
