import { getTranslations } from 'next-intl/server';

import type { ReviewView } from '@/lib/views/review';
import { Link } from '@/i18n/routing';
import { ApprovalBar } from '@/components/ApprovalBar';
import { HistoryPanel } from '@/components/HistoryPanel';
import { NotificationsPanel } from '@/components/NotificationsPanel';
import { ACTIVITY_KINDS } from '@/storage/types';
import { BADGE_IDS } from '@/domain/badges';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import { projectHistoryLabels } from '@/lib/history-labels';
import { ContributionsPanel } from './ContributionsPanel';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * レビューの画面 (docs/COLLABORATION.md §1・§2・§3)。
 *
 * ここまで「API はあるが使う口が無い」状態だった 3 つを 1 枚に集める:
 * 確認待ちの行列・貢献の集計・プロジェクト全体の履歴。3 つとも「プロジェクトを
 * across で見る」ものなので、コマの画面ではなくここに置く。
 *
 * **この画面に承認ボタンは置かない。** 一覧から中身を見ずに承認できてしまうと、
 * 承認の段 (§2.1) を作った意味 —「レビュアが確認した」という保証 — が消える。
 * 行列はコマを開くための入口であって、処理する場所ではない。
 */
export async function ReviewPageBody({
  view,
  locale,
}: {
  view: ReviewView;
  locale: string;
}) {
  const { project, queue, help, totals, viewer } = view;
  const id = project.id;
  const t = await getTranslations('Studio');
  const canReview = viewer.canReview;

  // kaos 層の呼び名はプロジェクトごとに変えられる (migrations/0015)。未設定なら元の
  // t('review.xxx') をそのまま使い、表示を変えない。
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(project, lc);
  const vocab = task.vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;
  // 使う層 (migrations/0016)。使わない層の件数はカードに出さない。
  const regionWord = task.multiClass ? t('editor.layerRegions') : g ? g.countSummaryObj : lc === 'ja' ? '対象' : 'objects';
  const kindOverrides: Record<string, string> = g
    ? {
        'kao.add': g.kindAdd,
        'kao.edit': g.kindEdit,
        'kao.confirm': g.kindConfirm,
        'kao.reject': g.kindReject,
        'kao.delete': g.kindDelete,
      }
    : {};

  const historyLabels = projectHistoryLabels(t as never, vocab, lc);

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
          {project.title}
        </h1>
        <div className="flex gap-4">
          {project.guidelines.trim() !== '' && (
            <Link
              href={`/projects/${id}/guidelines`}
              target="_blank"
              rel="noopener"
              className="text-sm text-brand-700 hover:underline dark:text-brand-400"
            >
              {t('project.guidelinesRead')} ↗
            </Link>
          )}
          <Link
            href={`/projects/${id}`}
            className="text-sm text-neutral-500 hover:underline dark:text-neutral-400"
          >
            ← {t('search.backToProject')}
          </Link>
        </div>
      </div>

      <div className="mt-6">
        <ApprovalBar
          total={totals.total}
          approved={totals.approved}
          needsReview={totals.needsReview}
          labels={{
            approved: t('review.approved'),
            needsReview: t('review.needs_review'),
            remaining: t('review.remaining'),
          }}
        />
      </div>

      {/* 自分が関わったコマへの他の人の動き。全履歴は下の「履歴」に別にある */}
      <section className="mt-8">
        <NotificationsPanel
          projectId={id}
          labels={{
            title: t('social.notifications'),
            empty: t('social.notifEmpty'),
            markRead: t('social.markRead'),
            unread: t('social.unreadCount'),
            loading: t('review.loading'),
            what: {
              ...ACTIVITY_KINDS.reduce<Record<string, string>>((acc, k) => {
                acc[k] = t(`review.kind.${k}` as never);
                return acc;
              }, {}),
              // 確かめただけの edit (storage/d1/notifications.ts の whatOf)
              'kao.confirm': t('review.kindConfirm.kao'),
              'char.confirm': t('review.kindConfirm.char'),
              ...kindOverrides,
              comment: t('social.comment'),
              'comment.help': t('social.commentHelp'),
            },
          }}
        />
      </section>

      <section className="mt-8">
        <h2 className="flex items-baseline gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
          {t('review.queue')}
          <span className="rounded-full border border-amber-500 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
            {queue.length}
          </span>
        </h2>

        {!canReview && queue.length > 0 && (
          <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
            {t('review.notReviewer')}
          </p>
        )}

        {queue.length === 0 ? (
          <p className="mt-3 text-neutral-500 dark:text-neutral-400">{t('review.queueEmpty')}</p>
        ) : (
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {queue.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/canvases/${c.id}`}
                  className="block overflow-hidden rounded-md border border-amber-500/60 hover:border-amber-500 dark:border-amber-500/40"
                >
                  <img
                    src={c.thumbData ?? c.thumbUrl ?? c.imageUrl}
                    alt={c.label}
                    loading="lazy"
                    className="h-28 w-full bg-neutral-100 object-contain dark:bg-neutral-900"
                  />
                  <div className="border-t border-neutral-200 px-2 py-1 text-xs dark:border-neutral-800">
                    <div className="truncate">{c.label}</div>
                    <div className="text-neutral-500 dark:text-neutral-400">
                      {task.layers.chars && `${c.nChars} ${t('projects.chars')}`}
                      {task.layers.regions &&
                        c.nKaos > 0 &&
                        `${task.layers.chars ? ' / ' : ''}${regionWord} ${c.nKaos}`}
                    </div>
                    {/* 人が結論を出した割合。**承認の条件ではなく進捗**
                        (承認 = レビュアがコマ全体に目を通した宣言)。
                        併記が無いと、どこまで人が見たコマなのか分からないまま承認することになる。 */}
                    <div className="text-neutral-500 dark:text-neutral-400">
                      {t('review.verifiedProgress', {
                        n: c.verified,
                        total: c.nChars + c.nKaos,
                      })}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 添削希望。コマ単位の needs_review より細かい粒度で「ここを見てほしい」 */}
      <section className="mt-10">
        <h2 className="flex items-baseline gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
          {t('review.help')}
          {help.length > 0 && (
            <span className="rounded-full border border-amber-500 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
              {help.length}
            </span>
          )}
        </h2>
        {help.length === 0 ? (
          <p className="mt-3 text-neutral-500 dark:text-neutral-400">{t('review.helpEmpty')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {help.map((h) => (
              <li key={h.id}>
                <Link
                  href={`/canvases/${h.canvasId}${h.targetKind === 'char' ? `?char=${h.targetId}` : h.targetKind === 'kao' ? `?kao=${h.targetId}` : ''}`}
                  className="block rounded-md border border-amber-500/60 p-2 text-sm hover:border-amber-500"
                >
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {h.canvasLabel} · {h.userName || '—'}
                  </span>
                  <p className="mt-1 truncate">{h.body}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="contributions" className="mt-10 scroll-mt-4">
        <ContributionsPanel
          projectId={id}
          labels={{
            title: t('review.contributions'),
            edits: t('review.contribEdits'),
            rejects: t('review.contribRejects'),
            reviews: t('review.contribReviews'),
            note: t('review.contribNote'),
            periodAll: t('review.periodAll'),
            period30: t('review.period30'),
            period7: t('review.period7'),
            loading: t('review.loading'),
            empty: t('review.historyEmpty'),
            level: t('review.level'),
            levelNote: t('review.levelNote'),
            badge: {
              ...BADGE_IDS.reduce<Record<string, string>>((acc, b) => {
                acc[b] = t(`review.badge.${b}` as never);
                return acc;
              }, {}),
              ...(g && { kao100: g.badgeKao100 }),
            },
          }}
        />
      </section>

      <section className="mt-10">
        <HistoryPanel scope="project" id={id} labels={historyLabels} />
      </section>
    </main>
    </div>
  );
}
