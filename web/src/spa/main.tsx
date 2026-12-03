/**
 * SPA entry. Decide the locale as the Next middleware did (path, `NEXT_LOCALE` cookie, browser languages;
 * may redirect: locale.ts), load its messages, then start the router.
 * The locale prefix (`/en`) is the router's basename, so routes and links are written without it.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ThemeProvider } from 'next-themes';
import { IntlProvider } from 'use-intl';

import '@/app/[locale]/globals.css';
import './fonts/inter.css';
import { getMetadata } from '@/constants/metadata';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { currentIntl, initIntl } from './intl';
import { resolveBootLocale, writeLocaleCookie } from './locale';
import { routes } from './routes';

async function boot() {
  const { pathname, search, hash } = window.location;
  const chosen = resolveBootLocale({
    pathname,
    rest: search + hash,
    cookie: document.cookie,
    languages: navigator.languages ?? [],
  });
  if (chosen.setCookie) writeLocaleCookie(chosen.setCookie);
  if (chosen.redirect) {
    window.location.replace(chosen.redirect);
    return;
  }
  const { locale } = chosen;

  await initIntl(locale);
  const { messages } = currentIntl();
  document.documentElement.lang = locale;
  // Next's generateMetadata in the layout: one title and description per locale, no page overrides them.
  const meta = getMetadata(locale);
  document.title = meta.title.default;
  document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);

  const router = createBrowserRouter(routes(locale), {
    basename: locale === DEFAULT_LOCALE ? undefined : `/${locale}`,
  });

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <IntlProvider locale={locale} messages={messages}>
          <RouterProvider router={router} />
        </IntlProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}

void boot();
