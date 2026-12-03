import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HttpError, requireProject } from '@/auth';
import { kouiAdminView } from '@/lib/views/koui-admin';
import { KouiAdminPageBody } from './body';

export default async function KouiAdminPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  let access;
  try {
    access = await requireProject(id, 'owner');
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 403)) notFound();
    throw e;
  }
  let view;
  try {
    view = await kouiAdminView(access);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  // Same function as GET /api/ui/projects/{id}/koui-admin. The display is shared with the SPA (body.tsx).
  return KouiAdminPageBody({ view, locale });
}
