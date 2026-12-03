import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { currentUser } from '@/auth';
import { adminProjectsView } from '@/lib/views/admin-overview';
import { getRepository } from '@/storage';
import { AdminProjectsPageBody } from '../body';

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Not-found (not 403) for everyone but site admins, so the page does not reveal itself.
  const user = await currentUser();
  if (!user?.isAdmin) notFound();
  // Same function as GET /api/ui/admin/projects. The display is shared with the SPA (../body.tsx).
  const view = await adminProjectsView(await getRepository(), user);
  return AdminProjectsPageBody({ view, locale });
}
