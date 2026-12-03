import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';

import { currentUser } from '@/auth';
import { listProjectsView } from '@/lib/projects-view';
import { getRepository } from '@/storage';
import { ProjectsPageBody } from './body';

export default async function ProjectsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const user = await currentUser();
  if (!user) redirect(`/${locale}`);

  const repo = await getRepository();
  // Same function as GET /api/v1/projects. The display is shared with the SPA (body.tsx).
  const view = await listProjectsView(repo, user);
  return ProjectsPageBody({ view, locale, user });
}
