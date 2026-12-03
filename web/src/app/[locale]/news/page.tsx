import { setRequestLocale } from 'next-intl/server';

import { NewsListPageBody } from './body';

/** The display is shared with the SPA (body.tsx). */
export default async function NewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return NewsListPageBody({ locale });
}
