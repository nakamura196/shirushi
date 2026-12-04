import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { holdDetailView } from '@/lib/views/holds';
import { HoldPageBody } from './body';

export default async function HoldPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string; holdId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id, holdId } = await params;
  setRequestLocale(locale);

  let view;
  try {
    // Same function as GET /api/ui/projects/{id}/holds/{holdId}; the body is shared with the SPA (body.tsx).
    view = await holdDetailView(await requireProject(id, 'viewer'), holdId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  return HoldPageBody({ view, locale, searchParams: await searchParams });
}
