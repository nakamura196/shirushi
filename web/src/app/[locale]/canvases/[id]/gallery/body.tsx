import { getTranslations } from 'next-intl/server';

import type { GalleryView } from '@/lib/views/gallery';
import { CropGallery } from '@/components/CropGallery';
import { Link } from '@/i18n/routing';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import type { SearchParams } from '@/lib/page-body';
import '../../../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * このコマから切り出した文字・花押を並べる (docs/TODO.md I)。
 *
 * **エディタとは別のページにしてある。** エディタは全画面で密度が高く、
 * ここを同居させると本業が窮屈になる。加えて、公開プロジェクトは未ログインでも
 * 閲覧できるので、**URL を渡すだけで関係者に見せられる**ことに意味がある。
 *
 * 権限は他の画面と同じ `requireCanvas(id, 'viewer')`。見えないものは 404 で返る。
 */
export async function GalleryPageBody({
  view,
  locale,
}: {
  view: GalleryView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { canvas, project, chars, kaos } = view;
  const id = canvas.id;
  const t = await getTranslations('Studio');

  // kaos 層の呼び名はプロジェクトごとに変えられる (migrations/0015)。未設定なら
  // 元の t('gallery.xxx') をそのまま使い、表示を変えない。
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(project, lc);
  const vocab = task.vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;

  const labels = {
    chars: t('gallery.chars'),
    kaos: task.multiClass ? t('editor.layerRegions') : g ? g.galleryKaos : t('gallery.kaos'),
    all: t('gallery.all'),
    unreadOnly: t('gallery.unreadOnly'),
    verifiedOnly: t('gallery.verifiedOnly'),
    empty: t('gallery.empty'),
    emptyKaos: g ? g.galleryEmptyKaos : t('gallery.emptyKaos'),
    exemplarOnly: t('gallery.exemplarOnly'),
    markNote: t('gallery.markNote'),
    size: t('gallery.size'),
    // 「読み」は文字の層の語。領域だけのプロジェクトでは出るのはクラス名なので言い換える。
    showLabels: task.layers.chars ? t('gallery.showLabels') : t('gallery.showNames'),
    openInEditor: t('gallery.openInEditor'),
    countChars: t('gallery.countChars'),
    countKaos: t('gallery.countKaos'),
    legend: t('gallery.legend'),
    // 値が空の切り出しに出す語。エディタの一覧 (canvases/[id]/body.tsx の regionUnnamed) と同じ規則。
    unnamed: task.multiClass
      ? t('editor.regionNoClass')
      : (t.raw('editor.regionNoValue') as string).replace('{attr}', vocab.attr),
    provenance: {
      auto: t('provenance.auto'),
      imported: t('provenance.imported'),
      fixed: t('provenance.fixed'),
      rejected: t('provenance.rejected'),
    },
  };

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
            {canvas.label || project.title}
          </h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            {project.title}
            {task.layers.chars && ` · ${canvas.nChars} ${t('gallery.countChars')}`}
            {task.layers.regions && canvas.nKaos > 0 && ` / ${canvas.nKaos} ${t('gallery.countKaos')}`}
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <Link
            href={`/canvases/${id}`}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {t('gallery.toEditor')}
          </Link>
          <Link
            href={`/projects/${project.id}`}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {t('editor.back')}
          </Link>
        </div>
      </div>

      <div className="mt-6">
        <CropGallery
          canvasId={id}
          imageUrl={canvas.imageUrl}
          imageWidth={canvas.width}
          imageHeight={canvas.height}
          chars={chars}
          kaos={kaos}
          layers={task.layers}
          classNames={Object.fromEntries(task.classes.filter((c) => c.id).map((c) => [c.id, c.name]))}
          labels={labels}
        />
      </div>

      {/* 出典。見せる用のページなので、どの画像から採ったかを必ず添える。 */}
      <p className="mt-12 break-all text-xs text-neutral-400 print:mt-6">
        {t('gallery.source')}:{' '}
        <a href={canvas.imageUrl} className="underline" rel="noreferrer">
          {canvas.imageUrl}
        </a>
      </p>
    </main>
    </div>
  );
}
