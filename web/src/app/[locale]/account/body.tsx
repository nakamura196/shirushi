import { getTranslations } from 'next-intl/server';

import type { AccountView } from '@/lib/account-view';
import { Link } from '@/i18n/routing';
import { ApiKeysPanel } from './ApiKeysPanel';
import '../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

export async function AccountPageBody({ view }: { view: AccountView; locale: string }) {
  const t = await getTranslations('Studio');
  const { user, keys } = view;

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
        {t('header.account')}
      </h1>
      <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
        {user.name} · {user.email}
        {user.isAdmin && (
          <span className="ml-2 rounded-full border border-neutral-300 px-2 py-0.5 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
            {t('projects.adminBadge')}
          </span>
        )}
        {user.isAdmin && (
          <Link href="/admin/projects" className="ml-2 text-xs underline">
            {t('admin.link')}
          </Link>
        )}
      </p>

      <h2 className="mt-10 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
        {t('project.apiKeys')}
      </h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{t('keys.intro')}</p>

      <ApiKeysPanel
        initialKeys={keys}
        labels={{
          create: t('keys.create'),
          namePlaceholder: t('keys.namePlaceholder'),
          shownOnce: t('keys.shownOnce'),
          copy: t('keys.copy'),
          copied: t('keys.copied'),
          revoke: t('keys.revoke'),
          empty: t('keys.empty'),
          created: t('keys.created'),
          lastUsed: t('keys.lastUsed'),
          never: t('keys.never'),
          docs: t('keys.docs'),
        }}
      />
    </main>
    </div>
  );
}
