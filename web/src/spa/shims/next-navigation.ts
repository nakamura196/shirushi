/**
 * `next/navigation` in the SPA (vite.config.ts alias). Used today: `notFound`, `redirect` (page bodies)
 * and `useSearchParams` (ToggleLanguage).
 */

import { useLocation } from 'react-router';
import { useMemo } from 'react';

import { NotFoundError, RedirectError } from '../errors';

export function notFound(): never {
  throw new NotFoundError();
}

/** Next's `redirect` takes a path with the locale prefix already in it (e.g. `/${locale}/login`). */
export function redirect(location: string): never {
  throw new RedirectError(location);
}

export const permanentRedirect = redirect;

export function useSearchParams(): URLSearchParams {
  const { search } = useLocation();
  return useMemo(() => new URLSearchParams(search), [search]);
}

export { usePathname, useRouter } from './routing';
