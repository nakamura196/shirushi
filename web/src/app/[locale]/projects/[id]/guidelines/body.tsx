import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import { Guidelines } from '@/components/Guidelines';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import type { GuidelinesView } from '@/lib/views/guidelines';
import type { SearchParams } from '@/lib/page-body';
import { GuidelinesEditor } from '../GuidelinesEditor';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * 作業方針のページ。
 *
 * もとはプロジェクトのトップに全文を開いて置いていた。方針が長くなると史料の一覧が
 * 押し下げられ、何度も来る人には毎回スクロールが増えるだけだった。
 * 方針を読みたいのは作業中に迷ったときなので、トップ・作業画面・レビュー画面から
 * このページへリンクを張る（作業画面からは別タブで開く）。
 */
export async function GuidelinesPageBody({
  view,
  locale,
}: {
  view: GuidelinesView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { project, viewer } = view;
  const id = project.id;
  const isOwner = viewer.isOwner;

  const t = await getTranslations('Studio');
  // 作業方針の入力例はプロジェクトごとに変えられる (migrations/0015)。未設定なら元の
  // t('project.guidelinesPlaceholder') をそのまま使い、表示を変えない。
  const lc = locale === 'en' ? 'en' : 'ja';
  const vocab = resolveTask(project, lc).vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">{project.title}</p>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
            {t('project.guidelines')}
          </h1>
        </div>
        <Link
          href={`/projects/${id}`}
          className="text-sm text-neutral-500 hover:underline dark:text-neutral-400"
        >
          ← {t('search.backToProject')}
        </Link>
      </div>

      <div className="mt-8">
        {isOwner ? (
          <GuidelinesEditor
            projectId={id}
            initial={project.guidelines}
            labels={{
              title: t('project.guidelines'),
              edit: t('project.guidelinesEdit'),
              save: t('project.guidelinesSave'),
              cancel: t('project.guidelinesCancel'),
              placeholder: g ? g.guidelinesPlaceholder : t('project.guidelinesPlaceholder'),
              empty: t('project.guidelinesEmpty'),
              preview: t('project.guidelinesPreview'),
              hint: t('project.guidelinesHint'),
            }}
          />
        ) : (
          <Guidelines
            markdown={project.guidelines}
            title={t('project.guidelines')}
            emptyHint={t('project.guidelinesEmpty')}
            bare
          />
        )}
      </div>
    </main>
    </div>
  );
}
