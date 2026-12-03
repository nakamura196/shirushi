import { getLocale, getTranslations } from 'next-intl/server';

import { SITE_CONFIG } from '@/constants/metadata';
import { buildLabel } from '@/lib/build-info';
import { Link } from '@/i18n/routing';

/**
 * Site footer: the name and what the tool is, links to the pages anyone can read (news, usage guide,
 * API reference) and a related tool. Shared by Next (layout.tsx) and the SPA (routes.tsx).
 *
 * A dark UTokyo Blue band in both themes, the same colour as the top page's stage. It has no top margin:
 * a margin showed the body's background between the page frame (.kh) and the footer, a band of another colour.
 * The name comes from SITE_CONFIG (env SHIRYO_SITE_NAME_*), like the header.
 */
export default async function Footer() {
  const locale = await getLocale();
  const [t, tCommon] = await Promise.all([getTranslations('Studio'), getTranslations('Common')]);
  const selfName = SITE_CONFIG.name[locale === 'en' ? 'en' : 'ja'];
  const year = new Date().getFullYear();

  const link = 'text-[#e7f3fd]/80 underline-offset-4 hover:text-white hover:underline';
  const head = 'mb-3 text-xs font-bold tracking-wider text-[#9dd1f8]';

  return (
    <footer className="bg-[#021c30] text-sm text-[#e7f3fd]/70">
      <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-10 sm:grid-cols-[2fr_1fr_1fr]">
        <div>
          <p className="text-base font-extrabold text-white">{selfName}</p>
          <p className="mt-2 max-w-sm leading-relaxed">{tCommon('description')}</p>
        </div>
        <nav aria-label={t('footer.site')}>
          <p className={head}>{t('footer.site')}</p>
          <ul className="space-y-2">
            <li>
              <Link href="/news" className={link}>
                {t('newsPage.title')}
              </Link>
            </li>
            <li>
              <Link href="/docs/usage" className={link}>
                {t('landing.usage')}
              </Link>
            </li>
            <li>
              {/* Served by the API Worker, not a SPA route: a plain link (full load). */}
              <a href="/api-docs" className={link}>
                {t('footer.api')}
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label={t('footer.related')}>
          <p className={head}>{t('footer.related')}</p>
          <ul className="space-y-2">
            <li>
              <a href="https://kasane.ldas.jp/" className={link} target="_blank" rel="noopener noreferrer">
                Kasane
              </a>
              <span className="block text-xs text-[#e7f3fd]/50">{t('footer.kasane')}</span>
            </li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto max-w-[1200px] px-4 py-4 text-xs text-[#e7f3fd]/50">
          © {year} {selfName}
          {buildLabel() && <span className="ml-3 font-mono">{buildLabel()}</span>}
        </p>
      </div>
    </footer>
  );
}
