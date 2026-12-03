import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';

// Localized 404. Rendered within [locale]/layout.tsx (so it keeps the header,
// footer and theme) whenever notFound() is thrown under a locale — including
// the [...rest] catch-all for unmatched paths. not-found.tsx receives no params,
// so the locale comes from the request context (set by the layout / middleware).
export default async function NotFound() {
  const t = await getTranslations('Studio');

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-6xl font-bold leading-none text-neutral-300 dark:text-neutral-700">404</p>
      <h1 className="mt-4 text-lg font-semibold">{t('notfound.title')}</h1>
      <p className="mt-2 text-sm text-neutral-500">{t('notfound.body')}</p>
      <Link
        href="/"
        className="mt-6 inline-block rounded-md bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700"
      >
        {t('notfound.home')}
      </Link>
    </main>
  );
}
