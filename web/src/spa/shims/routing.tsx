/**
 * `@/i18n/routing` in the SPA (vite.config.ts alias). Same names as next-intl's createNavigation:
 * paths are written without the locale prefix; the router's basename (`/en` or none) adds it.
 *
 * Used today: `Link`, `useRouter` (`push`, `replace(path, { locale })`, `refresh`), `usePathname`, `routing`.
 */

import { forwardRef, useMemo, type AnchorHTMLAttributes } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useRevalidator } from 'react-router';

import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/i18n/locales';
import { RedirectError } from '../errors';
import { currentIntl } from '../intl';
import { writeLocaleCookie } from '../locale';

export const routing = { locales: LOCALES, defaultLocale: DEFAULT_LOCALE, localePrefix: 'as-needed' } as const;

type Href = string | { pathname: string; query?: Record<string, string | number | undefined> };

function hrefToString(href: Href): string {
  if (typeof href === 'string') return href;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(href.query ?? {})) if (v !== undefined) q.set(k, String(v));
  const qs = q.toString();
  return qs ? `${href.pathname}?${qs}` : href.pathname;
}

/** The full path of `href` in `locale` (with the prefix when it is not the default). */
export function getPathname({ href, locale }: { href: Href; locale: string }): string {
  const path = hrefToString(href);
  return locale === DEFAULT_LOCALE ? path : `/${locale}${path === '/' ? '' : path}`;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: Href;
  /** Another language: a full page load, since its messages are not loaded. */
  locale?: string;
  prefetch?: boolean | null;
  scroll?: boolean;
  replace?: boolean;
};

/**
 * Before a full load into another language: write `NEXT_LOCALE`, as next-intl does on a switch. Without it,
 * going back to the default (unprefixed) locale would be redirected to the cookie's locale again (spa/locale.ts).
 */
function switchingTo(locale: string): void {
  if (locale !== currentIntl().locale && LOCALES.includes(locale as Locale)) writeLocaleCookie(locale as Locale);
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, locale, prefetch: _prefetch, scroll: _scroll, replace, onClick, ...rest },
  ref,
) {
  const to = hrefToString(href);
  if (locale) {
    return (
      <a
        ref={ref}
        href={getPathname({ href, locale })}
        onClick={(e) => {
          onClick?.(e);
          if (!e.defaultPrevented) switchingTo(locale);
        }}
        {...rest}
      />
    );
  }
  // Hash-only and external links are plain anchors, as under Next.
  if (/^([a-z]+:|#)/i.test(to)) return <a ref={ref} href={to} onClick={onClick} {...rest} />;
  return <RouterLink ref={ref} to={to} replace={replace} onClick={onClick} {...rest} />;
});

export function usePathname(): string {
  return useLocation().pathname;
}

export function useRouter() {
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  return useMemo(
    () => ({
      push: (href: string) => void navigate(href),
      replace: (href: string, opts?: { locale?: string }) => {
        if (opts?.locale) {
          switchingTo(opts.locale);
          window.location.replace(getPathname({ href, locale: opts.locale }));
        }
        else void navigate(href, { replace: true });
      },
      /** Next re-runs the server components; here the route loaders run again. */
      refresh: () => void revalidate(),
      back: () => void navigate(-1),
      forward: () => void navigate(1),
      prefetch: () => {},
    }),
    [navigate, revalidate],
  );
}

/** next-intl's `redirect({ href, locale })`. */
export function redirect({ href, locale }: { href: Href; locale: string }): never {
  throw new RedirectError(getPathname({ href, locale }));
}
