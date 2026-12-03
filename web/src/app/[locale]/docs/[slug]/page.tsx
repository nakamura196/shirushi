import { setRequestLocale } from 'next-intl/server';

import { DOCS } from '@/content/docs.generated';
import { DocPageBody } from './body';

/** The display is shared with the SPA (body.tsx). */
export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export default async function DocPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  return DocPageBody({ slug, locale });
}
