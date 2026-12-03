import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';

import { currentUser } from '@/auth';
import { emailLoginEnabled } from '@/auth/firebase';
import { homeView } from '@/lib/home-view';
import { getRepository } from '@/storage';
import { HomePageBody } from './body';

export default async function Home({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [sp, me, repo] = await Promise.all([searchParams, currentUser(), getRepository()]);
  // Same function as GET /api/v1/home. The display is shared with the SPA (body.tsx).
  const view = await homeView(repo, me);
  return HomePageBody({ view, locale, searchParams: sp, emailLoginEnabled: emailLoginEnabled() });
}
