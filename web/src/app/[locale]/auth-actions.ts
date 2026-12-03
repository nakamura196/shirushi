'use server';

import '@/server/next-context';
import { redirect } from 'next/navigation';
import { logout } from '@/auth';

export async function logoutAction(locale: string): Promise<void> {
  await logout();
  redirect(`/${locale}`);
}
