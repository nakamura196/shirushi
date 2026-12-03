import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';

import { currentUser } from '@/auth';
import { sessionView } from '@/lib/views/session';
import { getRepository } from '@/storage';
import { LoginPageBody } from './body';

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [sp, user] = await Promise.all([searchParams, currentUser()]);
  if (user) redirect(`/${locale}/projects`);

  // Same function as GET /api/ui/session. The display is shared with the SPA (body.tsx).
  const view = await sessionView(null, getRepository);
  return LoginPageBody({ view, locale, searchParams: sp });
}
