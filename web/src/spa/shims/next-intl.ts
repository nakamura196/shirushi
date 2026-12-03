/**
 * `next-intl` in the SPA (vite.config.ts alias). next-intl's client hooks are use-intl's;
 * the provider is mounted once in spa/main.tsx.
 */

export { useTranslations, useLocale, useFormatter, useMessages, hasLocale, IntlProvider as NextIntlClientProvider } from 'use-intl';
