import { getTranslations } from 'next-intl/server';

import type { SearchParams } from '@/lib/page-body';
import { OpenRunner } from './OpenRunner';
import '../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

const one = (v: string | string[] | undefined): string => ((Array.isArray(v) ? v[0] : v) ?? '').trim();

/** /open?manifest=<url>[&canvas=<id>] or /open?collection=<url>. No server data: the work is done by POST /api/v1/open. */
export async function OpenPageBody({ searchParams }: { locale: string; searchParams: SearchParams }) {
  const t = await getTranslations('Studio');
  return (
    <div className="kh kh-gen kh-plain kh-narrow">
      <OpenRunner
        manifest={one(searchParams.manifest)}
        collection={one(searchParams.collection)}
        canvas={one(searchParams.canvas)}
        labels={{
          signInTitle: t('open.signInTitle'),
          signInBody: t('open.signInBody'),
          signIn: t('open.signIn'),
          working: t('open.working'),
          loading: t('open.loading'),
          failed: t('open.failed'),
          noCanvas: t('open.noCanvas'),
          bad: t('open.bad'),
        }}
      />
    </div>
  );
}
