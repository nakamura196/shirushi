import { getTranslations } from 'next-intl/server';

import type { AddView } from '@/lib/views/add';
import type { SearchParams } from '@/lib/page-body';
import { AddCanvasesForm } from './AddCanvasesForm';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

export async function AddPageBody({
  view,
  locale,
}: {
  view: AddView;
  locale: string;
  searchParams: SearchParams;
}) {
  const id = view.project.id;
  const { hasProxy } = view;
  const t = await getTranslations('Studio');

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{t('add.title')}</h1>
      <AddCanvasesForm
        projectId={id}
        hasProxy={hasProxy}
        labels={{
          sourceTitle: t('add.sourceTitle'),
          sourceTitlePlaceholder: t('add.sourceTitlePlaceholder'),
          urls: t('add.urls'),
          load: t('add.load'),
          detected: t('add.detected'),
          confirm: t('add.confirm'),
          register: t('add.register'),
          registering: t('add.registering'),
          note: t('add.note'),
          noProxy: t('add.noProxy'),
          failed: t('add.failed'),
          collectionFound: t('add.collectionFound'),
          collectionTruncated: t('add.collectionTruncated'),
          collectionRegister: t('add.collectionRegister'),
        }}
      />
    </main>
    </div>
  );
}
