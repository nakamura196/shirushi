import { getTranslations } from 'next-intl/server';

import type { SearchParams } from '@/lib/page-body';
import type { SessionView } from '@/lib/views/session';
import '../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

const ERRORS = ['quota', 'invalid_email', 'expired', 'domain', 'cooldown', 'limited', 'disabled', 'failed'] as const;

/**
 * ログイン画面。Google と、メールのログインリンク (auth/firebase.ts) の 2 つの入口を並べる。
 * メールの入口は SHIRYO_FIREBASE_API_KEY が無ければ出さない。
 *
 * `?confirm=<番号>` で来た時は、リンクを別の端末で開いた場合。送ったアドレスを
 * 聞き直してから入れる (転送されたリンクで別の人が入るのを防ぐ)。
 */
export async function LoginPageBody({
  view,
  locale,
  searchParams: sp,
}: {
  view: SessionView;
  locale: string;
  searchParams: SearchParams;
}) {
  const t = await getTranslations('Studio');
  const str = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const next = str('next');
  const sent = str('sent');
  const confirm = str('confirm');
  const errorKey = ERRORS.find((e) => e === str('email_error'));
  const emailEnabled = view.emailLoginEnabled;

  const googleHref = `/api/auth/google/start${next.startsWith('/') ? `?next=${encodeURIComponent(next)}` : ''}`;
  const input =
    'w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900';
  const primary =
    'rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700';

  return (
    <div className="kh kh-gen kh-plain kh-narrow">
    <main className="px-4 py-12">
      <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{t('login.title')}</h1>

      {errorKey && (
        <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          {t(`login.error.${errorKey}`)}
        </p>
      )}
      {sent && (
        <p className="mt-6 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200">
          {t('login.sent', { email: sent })}
        </p>
      )}

      {confirm && emailEnabled ? (
        <form method="post" action="/api/auth/callback/email" className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            {t('login.confirmHeading')}
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{t('login.confirmNote')}</p>
          <input type="hidden" name="oobCode" value={confirm} />
          <input type="hidden" name="locale" value={locale} />
          <label className="block text-sm text-neutral-700 dark:text-neutral-300">
            {t('login.emailLabel')}
            <input type="email" name="email" required autoComplete="email" className={`mt-1 ${input}`} />
          </label>
          <button type="submit" className={primary}>
            {t('login.confirm')}
          </button>
        </form>
      ) : (
        <>
          <div className="mt-8">
            <a href={googleHref} className={`inline-block ${primary}`}>
              {t('login.google')}
            </a>
          </div>

          {emailEnabled && (
            <>
              <p className="my-8 text-center text-xs text-neutral-500">{t('login.or')}</p>
              <form method="post" action="/api/auth/email/start" className="space-y-3">
                <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
                  {t('login.emailHeading')}
                </h2>
                <p className="text-sm text-neutral-600 dark:text-neutral-400">{t('login.emailNote')}</p>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="next" value={next} />
                <label className="block text-sm text-neutral-700 dark:text-neutral-300">
                  {t('login.emailLabel')}
                  <input type="email" name="email" required autoComplete="email" className={`mt-1 ${input}`} />
                </label>
                <button type="submit" className={primary}>
                  {t('login.send')}
                </button>
              </form>
            </>
          )}
        </>
      )}
    </main>
    </div>
  );
}
