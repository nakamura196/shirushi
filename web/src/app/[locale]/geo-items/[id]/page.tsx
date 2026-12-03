import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';

import { GeoItemPageBody } from './body';

export default async function GeoItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return GeoItemPageBody({ id, locale, searchParams: await searchParams });
}
