import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { reviewView } from '@/lib/views/review';
import { ReviewPageBody } from './body';

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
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
  // Same function as GET /api/ui/projects/{id}/review. The display is shared with the SPA (body.tsx).
  const view = await reviewView(access);
  return ReviewPageBody({ view, locale });
}
