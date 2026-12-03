import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import { MetadataEditor } from '@/components/MetadataEditor';
import type { SourceView } from '@/lib/views/source';
import type { SearchParams } from '@/lib/page-body';
import { metadataEditorLabels } from '@/lib/field-labels';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import { LoadSourceCanvases } from './LoadSourceCanvases';
import { KouiSource, iiifSmall } from '../../koui/KouiSource';
import { Num, Ring } from '../../koui/KouiHome';
import { OpenDetailsLink } from '@/components/studio/OpenDetailsLink';
import '../../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * 史料 1 つのコマ一覧（ページ送り付き）。
 *
 * **プロジェクト画面から切り出した。** あちらは史料ごとに先頭 6 枚しか出さない —
 * 史料 123 件 / コマ 393 枚の実データで、全部並べると史料の数だけ問い合わせが飛び、
 * 393 枚のサムネイルが 1 画面に載ることになったため (docs/TODO.md K)。
 * 「続きを見る」の行き先がここで、**ここは 1 史料に閉じているので量が読める**。
 *
 * ページ送りはカーソルではなく番号。史料の中は並びが固定（`sort_order, label`）で、
 * 「12 ページ目の続きから」と戻れる方が校訂に向く。
 */
export async function SourcePageBody({
  view,
  locale,
}: {
  view: SourceView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { project, viewer } = view;
  const { canEdit } = viewer;
  const id = project.id;
  const sourceId = view.source.id;
  const t = await getTranslations('Studio');

  if (view.kind === 'koui') {
    return (
      <KouiSource
        projectId={id}
        projectTitle={view.project.title}
        sourceId={sourceId}
        title={view.source.title}
        pages={view.pages}
        prev={view.prev}
        next={view.next}
        me={view.me}
        canEdit={canEdit}
      />
    );
  }
  const { source, page, pages, total, canvases, nextCanvasId } = view;
  // 件数の呼び名と、出す層は review/page.tsx と同じ決め方にする (migrations/0015・0016)。
  // 未設定の花押プロジェクトでは、これまでどおり「花押」と出す。
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(view.project, lc);
  const g = task.vocab.customized ? genericLabels(task.vocab, lc) : null;
  const regionWord = task.multiClass ? t('editor.layerRegions') : g ? g.countSummaryObj : lc === 'ja' ? '対象' : 'objects';

  const prevSource = view.prev;
  const nextSource = view.next;
  const nAll = source.nCanvases;
  const pct = nAll ? (100 * source.nDone) / nAll : 0;
  const canvasesWord = t('projects.canvases');
  const href = (p: number) => `/projects/${id}/sources/${sourceId}?page=${p}`;

  return (
    <main className="kh kh-gen">
      <p className="ks-back">
        <Link className="kh-sub" href={`/projects/${id}`}>
          ← {t('search.backToProject')}
        </Link>
      </p>

      <section className="kh-hero">
        <div className="kh-hero-text">
          <h1>{source.title}</h1>
          <p className="kh-desc">
            {t('pages.source.countLine', { n: total, canvases: canvasesWord })}
            {source.attribution && `・${source.attribution}`}
          </p>
          <div className="kh-actions">
            {nAll > 0 &&
              (nextCanvasId ? (
                <Link className="kh-go" href={`/canvases/${nextCanvasId}`}>
                  {t('pages.source.next')}
                </Link>
              ) : (
                <span className="kh-go kh-go-done">{t('pages.source.allDone')}</span>
              ))}
            <OpenDetailsLink targetId="source-info" className="kh-sub">
              {t('pages.source.info')}
            </OpenDetailsLink>
          </div>
        </div>
        {nAll > 0 && (
          <>
            <Ring pct={pct} label={t('pages.ringLabel', { pct: pct.toFixed(1) })} />
            <dl className="kh-nums">
              <Num
                label={t('pages.project.numApproved')}
                value={source.nDone}
                sub={t('pages.project.numApprovedSub', { total: nAll.toLocaleString(), canvases: canvasesWord })}
                tone="ok"
              />
              <Num label={t('review.needs_review')} value={source.nReview} sub={canvasesWord} tone="pend" />
              <Num
                label={t('pages.source.numRest')}
                value={Math.max(0, nAll - source.nDone - source.nReview)}
                sub={canvasesWord}
              />
            </dl>
          </>
        )}
      </section>

      <section className="kh-card">
        <h2>{canvasesWord}</h2>
        {nAll === 0 && canEdit && source.sourceType === 'iiif' && source.sourceUrl && (
          <LoadSourceCanvases
            projectId={id}
            sourceId={sourceId}
            manifestUrl={source.sourceUrl}
            labels={{
              loading: t('open.loading'),
              failed: t('open.failed'),
              failures: t('open.loadFailures'),
            }}
          />
        )}
        <ul className="ks-pages">
          {canvases.map((c) => {
            const approved = c.status === 'approved';
            const review = c.status === 'needs_review';
            const counts = [
              task.layers.chars && `${c.nChars} ${t('projects.chars')}`,
              task.layers.regions && c.nKaos > 0 && `${regionWord} ${c.nKaos}`,
            ].filter(Boolean);
            return (
              <li
                key={c.id}
                className={approved ? 'is-done' : review ? 'is-review' : c.status === 'in_progress' ? 'is-going' : ''}
              >
                <Link href={`/canvases/${c.id}`}>
                  <span className="ks-thumb">
                    <img src={c.thumbData ?? iiifSmall(c.thumbUrl ?? c.imageUrl)} alt={c.label} loading="lazy" />
                    {approved && <span className="kh-seal">{t('pages.seal')}</span>}
                    {review && <span className="ks-claim is-pend">{t('review.needs_review')}</span>}
                  </span>
                  <span className="ks-label">{c.label}</span>
                  <span className="kh-chap-n">{counts.join(' / ')}</span>
                </Link>
                {(c.nChars > 0 || c.nKaos > 0) && (
                  <Link href={`/canvases/${c.id}/gallery`} className="ks-gal">
                    {t('gallery.link')}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
        {pages > 1 && (
          <nav className="kg-pager" aria-label={t('pages.source.pagerLabel')}>
            {page > 1 ? <Link href={href(page - 1)}>←</Link> : <span className="is-off">←</span>}
            <span className="kg-pos">
              {page} / {pages}
            </span>
            {page < pages ? <Link href={href(page + 1)}>→</Link> : <span className="is-off">→</span>}
          </nav>
        )}
      </section>

      {/* 史料の資料情報。プロジェクトが項目を定義していれば、その項目が入力欄として上に並ぶ
          (migrations/0018, docs/FIELD_DEFINITIONS.md)。たたんでおき、「資料情報を見る」で開く。 */}
      <details id="source-info" className="kh-card kh-set">
        <summary>{t('fields.sourceTitle')}</summary>
        <div className="kh-set-body">
          <MetadataEditor
            endpoint={`/sources/${sourceId}/metadata`}
            defs={view.project.fields?.source ?? []}
            canEdit={canEdit}
            lang={locale === 'en' ? 'en' : 'ja'}
            labels={metadataEditorLabels(t)}
            initial={view.metadata}
          />
        </div>
      </details>

      {(prevSource || nextSource) && (
        <nav className="ks-nav" aria-label={t('pages.source.neighbors')}>
          {prevSource ? <Link href={`/projects/${id}/sources/${prevSource.id}`}>← {prevSource.title}</Link> : <span />}
          {nextSource ? <Link href={`/projects/${id}/sources/${nextSource.id}`}>{nextSource.title} →</Link> : <span />}
        </nav>
      )}
    </main>
  );
}
