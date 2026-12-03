import { setRequestLocale } from 'next-intl/server';

import { NEWS } from '@/content/news';
import { NewsItemPageBody } from './body';

/** The display is shared with the SPA (body.tsx). */
export function generateStaticParams() {
  return NEWS.map((n) => ({ id: n.id }));
}

export default async function NewsItemPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return NewsItemPageBody({ id, locale });
}
