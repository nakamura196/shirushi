import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { projectView } from '@/lib/views/project';
import { SettingsPageBody } from './body';

export default async function SettingsIndexPage({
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
  // Same function as GET /api/ui/projects/{id}?view=all (the list view carries the settings); the body is shared with the SPA.
  const view = await projectView(access, { view: 'all' });
  return SettingsPageBody({ view, locale, searchParams: await searchParams });
}
