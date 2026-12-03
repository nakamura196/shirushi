import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';

import type { Provenance } from '@/storage/types';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import type { SearchView } from '@/lib/views/search';
import { SearchClient } from './SearchClient';

/**
 * 検索画面の入口。
 *
 * ここでやるのは認可と、絞り込みに使う史料の一覧だけ。結果そのものは
 * クライアントが `/api/v1/projects/{id}/search` を叩いて取る (画面と CLI が
 * 同じ REST を通るという約束を、この画面でも崩さないため)。
 */
export async function SearchPageBody({ view, locale }: { view: SearchView; locale: string }) {
  const { project, sources, initial } = view;
  const id = project.id;
  const t = await getTranslations('Studio');

  // 校異の確認では 1 行が 1 項目 (文字列) なので、1 行 = 1 文字を前提にした検索は使えない。
  if (project.workflow === 'koui') {
    return (
      <main className="px-4 py-10">
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{t('search.title')}</h1>
        <p className="mt-4 text-neutral-600 dark:text-neutral-300">{t('search.kouiUnsupported')}</p>
        <Link
          href={`/projects/${id}`}
          className="mt-4 inline-block text-sm text-neutral-500 hover:underline dark:text-neutral-400"
        >
          ← {t('search.backToProject')}
        </Link>
      </main>
    );
  }

  const provenanceLabels = Object.fromEntries(
    (['auto', 'imported', 'fixed', 'rejected'] as Provenance[]).map((p) => [
      p,
      t(`provenance.${p}`),
    ]),
  ) as Record<Provenance, string>;

  // kaos 層の呼び名・属性欄はプロジェクトごとに変えられる (migrations/0015)。未設定
  // (vocab.customized === false) の間は元の t() 呼び出しをそのまま使い、表示を変えない。
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(project, lc);
  const vocab = task.vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;
  const { attr } = vocab;
  // 使う層だけを検索のタブに出す (migrations/0016)。
  const kinds = [
    ...(task.layers.chars ? (['char'] as const) : []),
    ...(task.layers.regions ? (['kao'] as const) : []),
  ];

  return (
    <SearchClient
      projectId={id}
      sources={sources}
      kinds={kinds}
      classNames={Object.fromEntries(task.classes.filter((c) => c.id).map((c) => [c.id, c.name]))}
      initial={initial}
      labels={{
        title: t('search.title'),
        tabChar: t('search.tabChar'),
        tabKao: task.multiClass ? t('editor.layerRegions') : g ? g.searchTabKao : t('search.tabKao'),
        placeholderChar: t('search.placeholderChar'),
        placeholderKao: task.multiClass ? t('search.placeholderClass') : g ? vocab.placeholder : t('search.placeholderKao'),
        submit: t('search.submit'),
        clear: t('search.clear'),
        backToProject: t('search.backToProject'),
        allSources: t('search.allSources'),
        provenanceAll: t('search.provenanceAll'),
        provenanceVerified: t('search.provenanceVerified'),
        approvedOnly: t('search.approvedOnly'),
        approvedOnlyHint: t('search.approvedOnlyHint'),
        inventory: t('search.inventory'),
        inventoryHint: t('search.inventoryHint'),
        // 複数クラスのプロジェクトでは、この一覧は「人物別」ではなく「クラス別」。
        people: task.multiClass ? t('editor.regionClass') : g ? attr : t('search.people'),
        peopleEmpty: g ? g.searchPeopleEmpty : t('search.peopleEmpty'),
        empty: t('search.empty'),
        loading: t('search.loading'),
        count: t('search.count'),
        capped: t('search.capped'),
        cropNote: t('search.cropNote'),
        provenance: provenanceLabels,
      }}
    />
  );
}
