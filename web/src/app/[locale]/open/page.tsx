import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';

import { OpenPageBody } from './body';

export default async function OpenPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // No server data: the page runs POST /api/v1/open from the browser (it answers 401 when signed out).
  return OpenPageBody({ locale, searchParams: await searchParams });
}
