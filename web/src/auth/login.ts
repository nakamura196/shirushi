/**
 * ログインの最後の一手。Google でもメールのリンクでも、ここに合流する。
 * 入口ごとに書くと、片方だけ招待の受け取りを忘れる、といったずれが起きる。
 */

import { DEFAULT_LOCALE, LOCALES } from '@/i18n/locales';
import type { Repository, User } from '@/storage/types';
import { writeSession } from './session';

export { safeNext } from './next-path';

/** このアドレス宛の招待をメンバーシップに変えてから、セッションに id を記録する。 */
export async function completeLogin(repo: Repository, user: User): Promise<void> {
  await repo.claimInvites(user.email, user.id);
  await writeSession({ userId: user.id, sessionVersion: user.sessionVersion });
}

/** ログイン画面のパス。既定の言語は接頭辞なし (routing の localePrefix: 'as-needed')。 */
export function loginPath(locale: string | null | undefined): string {
  const l = LOCALES.find((x) => x === locale);
  return !l || l === DEFAULT_LOCALE ? '/login' : `/${l}/login`;
}
