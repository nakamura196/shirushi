import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

// Catch-all for unmatched paths under a locale (e.g. /ja/does-not-exist): render
// the localized 404 (app/[locale]/not-found.tsx) instead of Next's bare default.
// More specific routes (page.tsx, admin/…, s/[token], …) always win, so this
// only fires for genuinely unknown URLs.
export default async function CatchAllPage({
  params,
}: {
  params: Promise<{ locale: string; rest: string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  notFound();
}
