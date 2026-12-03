import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { sourceView } from '@/lib/views/source';
import { SourcePageBody } from './body';

export default async function SourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string; sourceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, id, sourceId } = await params;
  setRequestLocale(locale);

  let access;
  try {
    access = await requireProject(id, 'viewer');
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }

  const sp = await searchParams;
  let view;
  try {
    // Same function as GET /api/ui/projects/{id}/sources/{sourceId}; the body is shared with the SPA (body.tsx).
    view = await sourceView(access, sourceId, sp);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  return SourcePageBody({ view, locale, searchParams: sp });
}
