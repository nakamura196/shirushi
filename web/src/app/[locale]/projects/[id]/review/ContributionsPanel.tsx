'use client';

/**
 * 貢献の集計 (docs/COLLABORATION.md §3)。
 *
 * §3.2 の 3 原則をそのまま形にしている:
 *
 *   1. **期間で切れること。** 通算だけだと、先に始めた人が永久に上位を占め、
 *      後から入った人には届かない目標になる。既定は直近 30 日。
 *   2. **却下を修正と並べて数える。** 「これは違う」は正例と同じだけ学習データの
 *      質を左右する。数えないと、誰も却下しなくなり検出器は系統的な誤検出を学べない。
 *   3. **レビューを別立てで数える。** 直す人だけを数えると、確認する側の仕事が
 *      見えなくなる。
 *
 * 順位を大きく出さないのも意図的。**点そのものを目的にすると、推論結果を見ずに
 * 確定を連打するのが最適戦略になる** (§3 の落とし穴)。ここは「誰がどれだけ
 * 関わっているか」が分かれば足りる。
 */

import { useEffect, useState } from 'react';

import { api } from '@/lib/client';
import { earnedBadges, levelOf, nextLevelAt } from '@/domain/badges';
import type { Contribution } from '@/storage/types';

export interface ContributionsLabels {
  title: string;
  edits: string;
  rejects: string;
  reviews: string;
  note: string;
  periodAll: string;
  period30: string;
  period7: string;
  loading: string;
  empty: string;
  level: string;
  levelNote: string;
  badge: Record<string, string>;
}

type Period = 'all' | '30' | '7';

/** 期間の起点。`since` はサーバに渡す ISO 文字列 (null は通算)。 */
function sinceOf(p: Period, now: number): string | null {
  if (p === 'all') return null;
  return new Date(now - Number(p) * 24 * 60 * 60 * 1000).toISOString();
}

export function ContributionsPanel({
  projectId,
  labels,
}: {
  projectId: string;
  labels: ContributionsLabels;
}) {
  const [period, setPeriodState] = useState<Period>('30');
  const [rows, setRows] = useState<Contribution[] | null>(null);
  // 初回は必ず取りに行くので最初から busy。
  const [busy, setBusy] = useState(true);

  // busy を立てるのは効果の中ではなく、押した所で。効果の中で同期的に setState すると
  // 連鎖レンダになる (react-hooks/set-state-in-effect)。
  const setPeriod = (p: Period) => {
    setPeriodState(p);
    setBusy(true);
  };

  // 取得は効果の中で完結させる。**外に括り出した関数を効果から呼ぶと、
  // その中の setState が「効果の中の同期的な setState」と見なされる**
  // (react-hooks/set-state-in-effect)。await を挟んでいても同じ。
  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const since = sinceOf(period, Date.now());
        const q = since ? `?summary=1&since=${encodeURIComponent(since)}` : '?summary=1';
        const r = await api.get<{ contributions: Contribution[] }>(
          `/projects/${projectId}/activity${q}`,
        );
        if (alive) setRows(r.contributions);
      } catch {
        // 集計が読めなくても校訂は続けられる。黙って空にする。
        if (alive) setRows([]);
      } finally {
        if (alive) setBusy(false);
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [projectId, period]);

  const max = Math.max(1, ...(rows ?? []).map((r) => r.edits + r.rejects + r.reviews));

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.title}</h2>
        <div className="flex gap-1">
          {(
            [
              ['30', labels.period30],
              ['7', labels.period7],
              ['all', labels.periodAll],
            ] as [Period, string][]
          ).map(([p, label]) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md border px-2 py-0.5 text-xs ${
                period === p
                  ? 'border-brand-700 bg-brand-700 text-white'
                  : 'border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {busy && !rows ? (
        <p className="mt-3 text-sm text-neutral-500">{labels.loading}</p>
      ) : !rows || rows.length === 0 ? (
        <p className="mt-3 text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {rows.map((r) => {
            const total = r.edits + r.rejects + r.reviews;
            return (
              <li key={r.userId} className="text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-neutral-900 dark:text-neutral-100">
                      {r.userName || '—'}
                    </span>
                    {/* レベルの元は承認済みの数だけ (§3.2-1)。自分で確定した数では上がらない */}
                    <span
                      className="shrink-0 rounded-full border border-brand-600 px-1.5 text-[10px] text-brand-700 dark:text-brand-400"
                      title={`${r.approvedEdits} / ${nextLevelAt(r.approvedEdits)}`}
                    >
                      {labels.level} {levelOf(r.approvedEdits)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-neutral-500 dark:text-neutral-400">
                    {labels.edits} {r.edits} / {labels.rejects} {r.rejects} / {labels.reviews}{' '}
                    {r.reviews}
                  </span>
                </div>
                {/* 3 種を積んだ 1 本の帯。合計の大小より内訳が見えることを優先する */}
                <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
                  <span
                    className="bg-brand-600"
                    style={{ width: `${(r.edits / max) * 100}%` }}
                    aria-hidden
                  />
                  <span
                    className="bg-amber-500"
                    style={{ width: `${(r.rejects / max) * 100}%` }}
                    aria-hidden
                  />
                  <span
                    className="bg-neutral-400 dark:bg-neutral-500"
                    style={{ width: `${(r.reviews / max) * 100}%` }}
                    aria-hidden
                  />
                </div>
                {/* バッジは量ではなく行動の種類に付く (§3.3)。却下とレビューを
                    行動として誘導するのが目的なので、獲得済みだけを小さく並べる */}
                {earnedBadges(r).length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {earnedBadges(r).map((b) => (
                      <span
                        key={b.id}
                        className="rounded-full bg-neutral-100 px-1.5 text-[10px] text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"
                      >
                        {labels.badge[b.id] ?? b.id}
                      </span>
                    ))}
                  </div>
                )}
                <span className="sr-only">{total}</span>
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">{labels.note}</p>
      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{labels.levelNote}</p>
    </div>
  );
}
