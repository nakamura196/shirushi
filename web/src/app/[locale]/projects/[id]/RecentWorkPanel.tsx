import { Link } from '@/i18n/routing';
import { HistoryPanel, type HistoryLabels } from '@/components/HistoryPanel';
import type { RecentWork } from '@/storage/types';

/**
 * プロジェクトの画面の「最近の作業」(2026-09-29)。
 *
 * 誰がどれだけ進めたかと、直近の数件を、プロジェクトを開いたその場で見られるようにする。
 * 以前は確認待ちの画面の下の方 (貢献・履歴) にしか無く、ボタンの名前からは辿り着けなかった。
 * 詳しい集計・全履歴はそちらに残し、ここは要点だけ。
 */
/**
 * 新しい順の一覧に出さない記録。一括投入は 1 写真 1 行で数百件続き、ここの 8 件が
 * すべて「一括投入」になって人の作業が見えなくなった (2026-09-29、本番のカイロ)。
 * 全部の履歴は確認待ちの画面に残る。
 */
const EXCLUDED_KINDS = ['canvas.import'] as const;

export interface RecentWorkLabels {
  title: string;
  /** 例「直近 7 日」 */
  period: string;
  confirmed: string;
  fixed: string;
  added: string;
  rejected: string;
  canvases: string;
  none: string;
  /** 読む件数の上限で打ち切ったとき */
  capped: string;
  more: string;
  latest: string;
  history: HistoryLabels;
}

export function RecentWorkPanel({
  projectId,
  users,
  capped,
  latestCount,
  labels,
  bare = false,
}: {
  projectId: string;
  users: RecentWork[];
  capped: boolean;
  latestCount: number;
  labels: RecentWorkLabels;
  /** 外側の枠を描かない (呼び出し側が card の中に入れるとき) */
  bare?: boolean;
}) {
  const parts = (u: RecentWork) =>
    (
      [
        [labels.confirmed, u.confirmed],
        [labels.fixed, u.fixed],
        [labels.added, u.added],
        [labels.rejected, u.rejected],
      ] as [string, number][]
    ).filter(([, n]) => n > 0);

  return (
    <section className={bare ? '' : 'mt-8 rounded-md border border-neutral-200 p-4 dark:border-neutral-800'}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{labels.title}</h2>
        <Link
          href={`/projects/${projectId}/review#contributions`}
          className="text-sm text-brand-700 hover:underline dark:text-brand-400"
        >
          {labels.more} →
        </Link>
      </div>

      <p className="mt-2 text-xs text-neutral-500">{labels.period}</p>
      {users.length === 0 ? (
        <p className="mt-1 text-sm text-neutral-500">{labels.none}</p>
      ) : (
        <ul className="mt-1 space-y-1 text-sm">
          {users.map((u) => (
            <li key={u.userId} className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium text-neutral-900 dark:text-neutral-100">{u.userName || '—'}</span>
              <span className="text-neutral-700 dark:text-neutral-300">
                {parts(u)
                  .map(([name, n]) => `${name} ${n.toLocaleString()}`)
                  .join(' · ')}
              </span>
              <span className="text-xs text-neutral-500">
                {labels.canvases} {u.canvases.toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
      {capped && <p className="mt-1 text-xs text-neutral-500">{labels.capped}</p>}

      <div className="mt-4 text-sm">
        <HistoryPanel
          scope="project"
          id={projectId}
          limit={latestCount}
          excludeKinds={EXCLUDED_KINDS}
          title={labels.latest}
          labels={labels.history}
        />
      </div>
    </section>
  );
}
