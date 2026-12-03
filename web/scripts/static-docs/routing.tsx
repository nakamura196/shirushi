/**
 * `@/i18n/routing` for the static docs prerender (scripts/build-static-docs.mjs): plain links with the
 * locale prefix, no router. The SPA renders the same body with the real shim once its JavaScript runs.
 */
import type { AnchorHTMLAttributes } from 'react';

import { DEFAULT_LOCALE } from '@/i18n/locales';

let current = DEFAULT_LOCALE as string;
export function setLocale(locale: string): void {
  current = locale;
}

export function Link({ href, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string }) {
  const path = current === DEFAULT_LOCALE ? href : `/${current}${href === '/' ? '' : href}`;
  return <a href={path} {...rest} />;
}
