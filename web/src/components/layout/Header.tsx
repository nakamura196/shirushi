import '@/server/next-context';
import { getLocale } from 'next-intl/server';

import { currentUser } from '@/auth';
import { sessionView } from '@/lib/views/session';
import { logoutAction } from '@/app/[locale]/auth-actions';
import { getRepository } from '@/storage';
import { HeaderBody } from './HeaderBody';

/** 全画面共通のヘッダ (Next)。表示は SPA と共通の HeaderBody.tsx。 */
export default async function Header() {
  const [locale, user] = await Promise.all([getLocale(), currentUser()]);
  // 未読の数え方 (DB に触れない時は 0) と、メールで入れるかは lib/views/session.ts。
  const session = await sessionView(user, getRepository);
  return HeaderBody({ session, logout: logoutAction.bind(null, locale) });
}
