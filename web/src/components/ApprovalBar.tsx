/**
 * 承認の進み具合を 1 本の帯で見せる (docs/COLLABORATION.md §2.2)。
 *
 * Scripto は「全 media が approved なら item も approved」として資料単位の完了を出す。
 * こちらも同じ問いに答えられるようにする — 校訂の現場で最初に聞かれるのは
 * 「どこまで進んだか」で、それが見えないと人は続けられない。
 *
 * **分母はコマ数であって文字数ではない。** 文字数を分母にすると、字の多いコマを
 * 1 枚承認しただけで率が跳ね、進み具合の感覚と合わなくなる。
 *
 * サーバ側で描ける (状態を持たない) ので client component にしない。
 */

export interface ApprovalBarLabels {
  approved: string;
  needsReview: string;
  remaining: string;
}

export function ApprovalBar({
  total,
  approved,
  needsReview,
  labels,
  showNumbers = true,
}: {
  total: number;
  approved: number;
  needsReview: number;
  labels: ApprovalBarLabels;
  showNumbers?: boolean;
}) {
  if (total <= 0) return null;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const rest = Math.max(0, total - approved - needsReview);
  const rate = Math.round((approved / total) * 100);

  return (
    <div>
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800"
        role="img"
        aria-label={`${labels.approved} ${approved} / ${total}`}
      >
        <span className="bg-green-600" style={{ width: pct(approved) }} />
        <span className="bg-amber-500" style={{ width: pct(needsReview) }} />
      </div>
      {showNumbers && (
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
          {labels.approved} {approved}/{total} ({rate}%)
          {needsReview > 0 && ` · ${labels.needsReview} ${needsReview}`}
          {rest > 0 && ` · ${labels.remaining} ${rest}`}
        </p>
      )}
    </div>
  );
}
