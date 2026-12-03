import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import { SOURCE_STAGES, type SourceStage } from '@/storage/types';
import { RECENT_CAP, RECENT_DAYS, SOURCES_PER_PAGE } from '@/lib/project-limits';
import type { ProjectView } from '@/lib/views/project';
import { AutoSubmitSelect } from './AutoSubmitSelect';
import { RecentWorkPanel } from './RecentWorkPanel';
import { ProjectNav, projectNavLabels } from './ProjectNav';
import { projectHistoryLabels } from '@/lib/history-labels';
import { resolveTask } from '@/domain/task';
import { KouiHome, Num, Ring } from './koui/KouiHome';
import { GeoHome } from './geo/GeoHome';
import { iiifSmall } from './koui/KouiSource';
import './koui/koui-home.css';
import '@/components/studio/studio-pages.css';
import type { SearchParams } from '@/lib/page-body';

/** 一覧の 1 行に出す、1 項目あたりの値の数。 */
const ROW_FACET_VALUES = 3;
/** 「最近の作業」に並べる履歴の件数。 */
const RECENT_ENTRIES = 8;

/**
 * The project page from the point it has the data. **Shared by Next (page.tsx) and the SPA**
 * (its loader fetches GET /api/ui/projects/{id}). Must not import server code (page-body guard test).
 */
export async function ProjectPageBody({
  view,
  locale,
}: {
  view: ProjectView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { role, canEdit, isOwner } = view.viewer;
  const id = view.project.id;
  if (view.kind === 'geo') {
    return (
      <GeoHome projectId={id} title={view.project.title} description={view.project.description} isOwner={isOwner} canEdit={canEdit} />
    );
  }
  if (view.kind === 'koui') {
    return (
      <KouiHome
        projectId={id}
        title={view.project.title}
        description={view.project.description}
        p={view.progress}
        holds={view.holds}
        today={view.today}
        me={view.me}
        isOwner={isOwner}
        canEdit={canEdit}
        hasGuidelines={view.hasGuidelines}
        buddies={view.buddies}
        myLevel={view.myLevel}
        myReplies={view.myReplies}
      />
    );
  }

  const { project } = view;
  const t = await getTranslations('Studio');
  const { q, stage, page, facetParams } = view.query;
  const filters = project.facets
    .map((label, i) => ({ label, value: facetParams[i] }))
    .filter((f) => f.value !== '');
  const showMembers = view.viewer.seesMembers;
  const { recent, mine } = view;
  const { rows, total, pages, allCount, counts, facets, facetValues } = view.list;
  const sources = rows.map((r) => r.source);
  const nAll = view.totals.canvases;
  const nApproved = view.totals.approved;
  const nReview = view.totals.review;
  const nSourcesDone = view.totals.sourcesDone;
  const pct = view.totals.pct;
  const checkedBoxes = view.totals.checkedBoxes;
  const nextCanvasId = view.nextCanvasId;
  const checks = { project: { total: view.totals.totalBoxes } };

  /** 今の条件を保ったまま一部だけ変えた URL。条件を変えたらページは 1 に戻す。 */
  const listHref = (next: { q?: string; stage?: SourceStage | null; page?: number }) => {
    const u = new URLSearchParams();
    const nq = next.q ?? q;
    const ns = next.stage === undefined ? stage : next.stage;
    const np = next.page ?? 1;
    if (nq) u.set('q', nq);
    if (ns) u.set('stage', ns);
    facetParams.forEach((v, i) => v && u.set(`f${i}`, v));
    if (np > 1) u.set('page', String(np));
    const qs = u.toString();
    return `/projects/${id}${qs ? `?${qs}` : ''}#sources`;
  };

  const hasGuidelines = project.guidelines.trim() !== '';

  const canvasesWord = t('projects.canvases');
  const pager = (cls: string) => (
    <nav className={cls} aria-label={t('pages.project.pagerLabel')}>
      {page > 1 ? (
        <Link href={listHref({ page: page - 1 })}>{t('project.prevPage')}</Link>
      ) : (
        <span className="is-off">{t('project.prevPage')}</span>
      )}
      <span className="kg-pos">
        {Math.min(page, pages)} / {pages}
      </span>
      {page < pages ? (
        <Link href={listHref({ page: page + 1 })}>{t('project.nextPage')}</Link>
      ) : (
        <span className="is-off">{t('project.nextPage')}</span>
      )}
    </nav>
  );

  return (
    <main className="kh kh-gen">
      {/* Members and settings are their own pages (one screen = one thing you save). */}
      <ProjectNav
        projectId={id}
        active="overview"
        showMembers={showMembers}
        isOwner={isOwner}
        labels={projectNavLabels(t as never)}
      />
      <section className="kh-hero">
        <div className="kh-hero-text">
          <h1>{project.title}</h1>
          {project.description && <p className="kh-desc">{project.description}</p>}
          {role && (
            <p className="kh-desc">
              {t('project.yourRole')}: {(t.raw('projects.roles') as Record<string, string>)[role]}
            </p>
          )}
          <div className="kh-actions">
            {nAll > 0 &&
              (nextCanvasId ? (
                <Link className="kh-go" href={`/canvases/${nextCanvasId}`}>
                  {canEdit ? t('pages.project.continue') : t('pages.project.openCanvas')}
                </Link>
              ) : (
                <span className="kh-go kh-go-done">{t('pages.project.allDone')}</span>
              ))}
            {/* 作業方針は別ページ。全文をここに開いて置くと史料の一覧を押し下げる。
                まだ書かれていなければ、書ける owner にだけ入口を出す。 */}
            {(hasGuidelines || isOwner) && (
              <Link className="kh-sub" href={`/projects/${id}/guidelines`}>
                {hasGuidelines ? t('project.guidelinesRead') : t('project.guidelinesWrite')}
              </Link>
            )}
            <Link className="kh-sub" href={`/projects/${id}/review`}>
              {t('pages.project.reviewLink', { n: nReview })}
            </Link>
            {/* 校異の確認では 1 行が 1 文字ではなく 1 項目なので、検索は対応しない。 */}
            {project.workflow !== 'koui' && (
              <Link className="kh-sub" href={`/projects/${id}/search`}>
                {t('project.search')}
              </Link>
            )}
            {/* 書き出しは API にしか無く、画面から取り出す道が無かった (ペルソナ評価 S-04)。 */}
            <Link className="kh-sub" href={`/projects/${id}/export`}>
              {t('export.open')}
            </Link>
            {canEdit && (
              <Link className="kh-sub" href={`/projects/${id}/add`}>
                {t('project.addCanvases')}
              </Link>
            )}
          </div>
        </div>
        {nAll > 0 && (
          <>
            <Ring pct={pct} label={t('pages.ringLabel', { pct: pct.toFixed(1) })} />
            <dl className="kh-nums">
              <Num
                label={t('pages.project.numApproved')}
                value={nApproved}
                sub={t('pages.project.numApprovedSub', { total: nAll.toLocaleString(), canvases: canvasesWord })}
                tone="ok"
              />
              <Num label={t('review.needs_review')} value={nReview} sub={canvasesWord} tone="pend" />
              <Num label={t('review.remaining')} value={Math.max(0, nAll - nApproved - nReview)} sub={canvasesWord} />
              {checks.project.total > 0 && (
                <Num
                  label={t('review.checked')}
                  value={checkedBoxes}
                  sub={`/ ${checks.project.total.toLocaleString()}`}
                />
              )}
              <Num label={t('pages.project.numSourcesDone')} value={nSourcesDone} sub={`/ ${view.totals.sources}`} />
            </dl>
          </>
        )}
      </section>

      {mine && (
        <section className="kh-card kh-me">
          <h2>{t('pages.project.meTitle', { days: RECENT_DAYS })}</h2>
          <div className="kh-me-grid">
            <Num label={t('project.recentConfirmed')} value={mine.confirmed} />
            <Num label={t('project.recentFixed')} value={mine.fixed} />
            <Num label={t('project.recentAdded')} value={mine.added} />
            <Num label={t('project.recentCanvases')} value={mine.canvases} sub={canvasesWord} />
          </div>
        </section>
      )}

      <section className="kh-card" id="sources">
        <h2>{t('project.sources')}</h2>
        <p className="kh-note">{t('pages.project.sourcesNote')}</p>
        {allCount === 0 && !q ? (
          <p className="kh-note">{t('project.noSources')}</p>
        ) : (
          <>
            {/* 絞り込み。JS を使わない GET フォームなので、URL を送れば同じ絞り込みを共有できる。
                段階の件数は名前の絞り込みだけを受ける（押す前に何件あるか見えるように）。 */}
            <form method="get" action={`#sources`} className="kf">
              <label className="kf-field">
                <span className="vh">{t('pages.project.filterQLabel')}</span>
                <input type="search" name="q" defaultValue={q} placeholder={t('project.filterQ')} />
              </label>
              {stage && <input type="hidden" name="stage" value={stage} />}
              {facets.map((f, i) =>
                f.values.length === 0 && !facetParams[i] ? null : (
                  <AutoSubmitSelect
                    key={f.label}
                    name={`f${i}`}
                    defaultValue={facetParams[i]}
                    aria-label={f.label}
                    className={`kf-select ${facetParams[i] ? 'is-on' : ''}`}
                  >
                    <option value="">
                      {f.label}: {t('project.filterAll')}
                    </option>
                    {/* 選んだ値が他の絞り込みで 0 件になっても、選択を外せるように残す */}
                    {facetParams[i] && !f.values.some((v) => v.value === facetParams[i]) && (
                      <option value={facetParams[i]}>
                        {f.label}: {facetParams[i]} (0)
                      </option>
                    )}
                    {f.values.map((v) => (
                      <option key={v.value} value={v.value}>
                        {f.label}: {v.value} ({v.n})
                      </option>
                    ))}
                  </AutoSubmitSelect>
                ),
              )}
              <button type="submit" className="kf-btn">
                {t('project.filterSubmit')}
              </button>
              {(q || stage || filters.length > 0) && (
                <Link href={`/projects/${id}#sources`} className="kh-sub">
                  {t('project.filterClear')}
                </Link>
              )}
            </form>
            <div className="kc-row">
              {([null, ...SOURCE_STAGES] as (SourceStage | null)[]).map((k) => {
                const active = k === stage;
                const n = k ? counts[k] : allCount;
                return (
                  <Link
                    key={k ?? 'all'}
                    href={listHref({ stage: k })}
                    aria-current={active ? 'true' : undefined}
                    className={`kc ${active ? 'is-on' : ''} ${n === 0 && !active ? 'is-zero' : ''}`}
                  >
                    {k ? t(`project.stage_${k}`) : t('project.filterAll')} <b>{n}</b>
                  </Link>
                );
              })}
            </div>

            {sources.length === 0 ? (
              <p className="kh-note">{t('project.noMatch')}</p>
            ) : (
              <>
                <p className="kh-note">
                  {t('project.sourcesRange', {
                    total,
                    from: (page - 1) * SOURCES_PER_PAGE + 1,
                    to: (page - 1) * SOURCES_PER_PAGE + sources.length,
                  })}
                </p>
                <ul className="kh-board kb-thumbs">
                  {rows.map(({ source: s, thumb, checkPct: chkPct }) => {
                    const src = thumb && (thumb.thumbData ?? iiifSmall(thumb.thumbUrl ?? thumb.imageUrl));
                    const fin = s.nCanvases > 0 && s.nDone >= s.nCanvases;
                    const per = (n: number) => (s.nCanvases ? `${(100 * n) / s.nCanvases}%` : '0%');
                    const facetLine = project.facets
                      .map((label) => {
                        // 値が多い項目（宛所が 20 件など）で行が何段にもならないよう頭だけ出す
                        const vs = (facetValues[s.id] ?? []).filter((e) => e.label === label).map((e) => e.value);
                        if (!vs.length) return '';
                        const shown = vs.slice(0, ROW_FACET_VALUES).join('、');
                        const rest = vs.length - ROW_FACET_VALUES;
                        return `${label}: ${shown}${rest > 0 ? t('project.facetsMore', { n: rest }) : ''}`;
                      })
                      .filter(Boolean)
                      .join(' ・ ');
                    return (
                      <li key={s.id} className={fin ? 'is-done' : s.nDone || s.nReview || chkPct ? 'is-going' : ''}>
                        <Link href={`/projects/${id}/sources/${s.id}`}>
                          <span className="kb-th">{src && <img src={src} alt="" loading="lazy" />}</span>
                          <span className="kb-body">
                            <span className="kh-chap">{s.title}</span>
                            {facetLine && <span className="kh-chap-n">{facetLine}</span>}
                            <span className="kh-bar">
                              <i className="ok" style={{ width: per(s.nDone) }} />
                              <i className="pend" style={{ width: per(s.nReview) }} />
                            </span>
                            <span className="kh-chap-n">
                              {/* 史料ごとの承認率 (COLLABORATION.md §2.2)。分母はコマ数 */}
                              {t('pages.project.approvedPart', { done: s.nDone, total: s.nCanvases, canvases: canvasesWord })}
                              {s.nReview > 0 && `・${t('pages.project.reviewPart', { n: s.nReview })}`}
                              {chkPct > 0 && `・${t('pages.project.checkPart', { pct: chkPct })}`}
                            </span>
                          </span>
                          {fin && <span className="kh-seal">{t('pages.seal')}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {pages > 1 && pager('kg-pager')}
              </>
            )}
          </>
        )}
      </section>

      <div className="kh-two">
        {recent && (
          <section className="kh-card kh-panel">
            <RecentWorkPanel
              bare
              projectId={id}
              users={recent.users}
              capped={recent.capped}
              latestCount={RECENT_ENTRIES}
              labels={{
                title: t('project.recentTitle'),
                period: t('project.recentPeriod', { days: RECENT_DAYS }),
                confirmed: t('project.recentConfirmed'),
                fixed: t('project.recentFixed'),
                added: t('project.recentAdded'),
                rejected: t('project.recentRejected'),
                canvases: t('project.recentCanvases'),
                none: t('project.recentNone'),
                capped: t('project.recentCapped', { n: RECENT_CAP.toLocaleString() }),
                more: t('project.recentMore'),
                latest: t('project.recentLatest'),
                history: projectHistoryLabels(t as never, resolveTask(project, locale === 'en' ? 'en' : 'ja').vocab, locale === 'en' ? 'en' : 'ja'),
              }}
            />
          </section>
        )}
      </div>
    </main>
  );
}
