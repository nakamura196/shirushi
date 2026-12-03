import '@/server/next-context';
import { setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';

import { currentUser } from '@/auth';
import { accountView } from '@/lib/account-view';
import { getRepository } from '@/storage';
import { AccountPageBody } from './body';

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const me = await currentUser();
  if (!me) redirect(`/${locale}`);

  const repo = await getRepository();
  // Same function as GET /api/v1/me. The display is shared with the SPA (body.tsx).
  const view = await accountView(repo, me);
  return AccountPageBody({ view, locale });
}
