import { getLocale, getTranslations } from 'next-intl/server';

import { SITE_CONFIG } from '@/constants/metadata';
import type { SessionView } from '@/lib/views/session';
import { Link } from '@/i18n/routing';
import { ToggleLanguage } from '@/components/layout/ToggleLanguage';
import { ToggleTheme } from '@/components/layout/ToggleTheme';
import UserMenu from '@/components/layout/UserMenu';

/**
 * 全画面共通のヘッダの表示部分。**Next (Header.tsx) と SPA で共通。** サーバのコードを import しない。
 * ログイン状態を必ず見せる (どこにいても、自分がログインしているかが分かるように)。
 */
export async function HeaderBody({
  session,
  logout,
}: {
  session: SessionView;
  logout: (formData: FormData) => Promise<void>;
}) {
  const [t, locale] = await Promise.all([getTranslations('Studio'), getLocale()]);
  // 名乗りは環境変数由来の 1 か所 (SITE_CONFIG) から取る。辞書の Common.title を
  // 読んでいた頃は、SHIRYO_SITE_NAME_JA を設定しても左上だけ元の名前が残った。
  const selfName = SITE_CONFIG.name[locale === 'en' ? 'en' : 'ja'];
  const { user, unread, emailLoginEnabled } = session;

  return (
    <header data-site-header className="sticky top-0 z-50 flex h-14 items-center justify-between border-b border-neutral-200 bg-white px-3 sm:px-6 dark:border-neutral-800 dark:bg-neutral-900">
      <Link href="/" className="flex shrink-0 items-center transition-opacity hover:opacity-80">
        <span className="text-lg leading-none font-bold text-neutral-900 sm:text-xl dark:text-neutral-100">
          {selfName}
        </span>
      </Link>

      <div className="flex items-center gap-3 sm:gap-4">
        <ToggleTheme />
        <ToggleLanguage />

        {user ? (
          <div className="flex items-center gap-1 sm:gap-2">
            <Link
              href="/projects"
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              {t('header.projects')}
              {unread > 0 && (
                <span
                  title={t('header.unread', { n: unread })}
                  aria-label={t('header.unread', { n: unread })}
                  className="min-w-5 rounded-full bg-brand-700 px-1.5 py-0.5 text-center text-[11px] leading-none font-medium text-white"
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
            <UserMenu
              name={user.name}
              email={user.email}
              logout={logout}
              labels={{ account: t('header.account'), logout: t('header.logout') }}
            />
          </div>
        ) : emailLoginEnabled ? (
          // メールでも入れる時は、2 つの入口を並べたログイン画面へ。
          <Link
            href="/login"
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            {t('login.headerButton')}
          </Link>
        ) : (
          <a
            href="/api/auth/google/start"
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            {t('header.login')}
          </a>
        )}
      </div>
    </header>
  );
}
