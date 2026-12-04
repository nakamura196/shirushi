/**
 * Language choice on a full page load, as the Next middleware (next-intl 4, `localePrefix: 'as-needed'`) did it.
 * The static host cannot redirect, so the SPA does it before the first render.
 *
 * Recorded on production with curl, 2026-11-13 (document requests):
 *   - Unprefixed path (any page, not only `/`): the `NEXT_LOCALE` cookie, else Accept-Language, else the default.
 *     A non-default result → 307 to `/<locale><path><query>`. `/login` + `NEXT_LOCALE=en` → `/en/login`.
 *     The cookie wins over the header: Accept-Language en + `NEXT_LOCALE=ja` stays on `/login`.
 *   - `/<default>/...` (e.g. `/ja/projects`) → 307 to the unprefixed path.
 *   - `/en/...` is en, whatever the cookie or header says.
 *   - The cookie is written (`NEXT_LOCALE=<locale>; Path=/; SameSite=lax`, session cookie) when it holds another
 *     locale, or when there is none and Accept-Language would pick another one. `/en` with Accept-Language en
 *     and no cookie writes nothing.
 * In the browser, `navigator.languages` stands in for Accept-Language (the browser builds the header from it).
 *
 * A language switch inside the app writes the cookie before the page load (`writeLocaleCookie`), as next-intl's
 * `Link` / `router.replace` with `locale` do; otherwise switching to the default locale would be sent back.
 */

import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/i18n/locales';

export const LOCALE_COOKIE = 'NEXT_LOCALE';

function isLocale(v: string | undefined): v is Locale {
  return LOCALES.includes(v as Locale);
}

/**
 * The first supported language in the browser's list, by primary subtag (`en-US` → en). Undefined when the
 * list is empty or has none of ours. (next-intl uses @formatjs "best fit"; with only ja and en the result is the same.)
 */
export function preferredLocale(languages: readonly string[]): Locale | undefined {
  for (const tag of languages) {
    const primary = tag.split('-')[0]?.toLowerCase();
    if (isLocale(primary)) return primary;
  }
  return undefined;
}

export function readLocaleCookie(cookie: string): Locale | undefined {
  for (const part of cookie.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === LOCALE_COOKIE && isLocale(v)) return v;
  }
  return undefined;
}

export interface BootInput {
  pathname: string;
  /** `location.search` + `location.hash` (kept on a redirect). */
  rest: string;
  cookie: string;
  languages: readonly string[];
}

export interface BootLocale {
  locale: Locale;
  /** Go here instead of rendering (Next's 307). */
  redirect?: string;
  /** Write the cookie with this value. */
  setCookie?: Locale;
}

export function resolveBootLocale(input: BootInput, defaultLocale: Locale = DEFAULT_LOCALE): BootLocale {
  const { pathname, rest } = input;
  const first = pathname.split('/')[1];
  const cookie = readLocaleCookie(input.cookie);
  const accept = preferredLocale(input.languages);

  // The cookie rule of next-intl's syncCookie, for the locale this load ends up in.
  const sync = (locale: Locale): Locale | undefined =>
    (cookie !== undefined && cookie !== locale) || (cookie === undefined && accept !== locale) ? locale : undefined;

  if (isLocale(first)) {
    const locale = first;
    const setCookie = sync(locale);
    if (locale === defaultLocale) {
      // Keep exactly one leading slash: `/ja//evil.example` must not become `//evil.example`,
      // which the browser reads as another host (open redirect).
      const stripped = '/' + pathname.slice(locale.length + 1).replace(/^[/\\]+/, '');
      return { locale, redirect: stripped + rest, setCookie };
    }
    return { locale, setCookie };
  }

  const locale = cookie ?? accept ?? defaultLocale;
  if (locale !== defaultLocale) {
    return { locale, redirect: `/${locale}${pathname === '/' ? '' : pathname}${rest}`, setCookie: sync(locale) };
  }
  return { locale, setCookie: sync(locale) };
}

/** The cookie string next-intl writes (`syncLocaleCookie`), session cookie. */
export function localeCookieString(locale: Locale): string {
  return `${LOCALE_COOKIE}=${locale};path=/;sameSite=lax;`;
}

export function writeLocaleCookie(locale: Locale): void {
  document.cookie = localeCookieString(locale);
}
