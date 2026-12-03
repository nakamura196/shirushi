import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { addView } from '@/lib/views/add';
import { AddPageBody } from './body';

export default async function AddCanvasesPage({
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
    access = await requireProject(id, 'editor');
  } catch (e) {
    if (e instanceof HttpError) notFound();
    throw e;
  }

  // Same function as GET /api/ui/projects/{id}/add; the body is shared with the SPA (body.tsx).
  const view = await addView(access);
  return AddPageBody({ view, locale, searchParams: await searchParams });
}
