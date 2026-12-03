import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { holdsView } from '@/lib/views/holds';
import { HoldsPageBody } from './body';

export default async function HoldsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  let access;
  try {
    access = await requireProject(id, 'viewer');
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  // Same function as GET /api/ui/projects/{id}/holds; the body is shared with the SPA (body.tsx).
  const view = await holdsView(access);
  return HoldsPageBody({ view, locale, searchParams: await searchParams });
}
