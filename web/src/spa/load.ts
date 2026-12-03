/**
 * Loader helpers. A page loader fetches its view (GET /api/ui/..., step C) and awaits the page body
 * shared with Next; the result is a React element kept in the loader data.
 */

import type { ReactNode } from 'react';
import { redirect, type LoaderFunctionArgs } from 'react-router';

import NotFound from '@/app/[locale]/not-found';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { searchParamsFromUrl, type SearchParams } from '@/lib/page-body';
import type { SessionView } from '@/lib/views/session';
import { NotFoundError, RedirectError } from './errors';
import { currentIntl, localeFromPath } from './intl';

export interface PageArgs {
  params: Record<string, string>;
  url: URL;
  searchParams: SearchParams;
  locale: string;
  signal: AbortSignal;
}

/**
 * GET a view. Like the Next pages (`notFound()` on any access error), 401 / 403 / 404 show the 404 page,
 * so a private project looks the same as a missing one.
 */
export async function getView<T>(
  path: string,
  signal?: AbortSignal,
  opts: { /** Where to go on 401 instead of the 404 page (Next's `redirect` for signed-out users). */ unauthorized?: string } = {},
): Promise<T> {
  const res = await fetch(path, { signal, headers: { accept: 'application/json' }, credentials: 'same-origin' });
  if (res.status === 401 && opts.unauthorized) throw new RedirectError(opts.unauthorized);
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new NotFoundError();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** `/ja/projects` → `/projects`; `/en/x` → `/x` in the en tree. Null when it leaves the current locale. */
function inAppPath(location: string): string | null {
  const { locale } = currentIntl();
  const target = localeFromPath(location);
  if (target !== locale) return null;
  const prefix = `/${target}`;
  const stripped =
    location === prefix || location.startsWith(`${prefix}/`) || location.startsWith(`${prefix}?`)
      ? location.slice(prefix.length) || '/'
      : location;
  // The default locale is unprefixed; `/ja/...` is only accepted and stripped.
  return target === DEFAULT_LOCALE || stripped !== location ? stripped : location;
}

export type PageData = { element: ReactNode };

export function pageLoader(load: (a: PageArgs) => Promise<ReactNode>) {
  return async ({ params, request }: LoaderFunctionArgs): Promise<PageData | Response> => {
    const url = new URL(request.url);
    const args: PageArgs = {
      params: params as Record<string, string>,
      url,
      searchParams: searchParamsFromUrl(url),
      locale: currentIntl().locale,
      signal: request.signal,
    };
    try {
      return { element: await load(args) };
    } catch (e) {
      if (e instanceof NotFoundError) return { element: await NotFound() };
      if (e instanceof RedirectError) {
        const path = inAppPath(e.location);
        if (path === null) {
          window.location.assign(e.location);
          return { element: null };
        }
        return redirect(path);
      }
      throw e;
    }
  };
}

/**
 * GET /api/ui/session, shared by the root loader (header) and the page loaders that need the viewer
 * (home, login, project list), which run at the same time on a navigation: one request, not two.
 * Not tied to one loader's signal, since another loader may still be waiting for it.
 */
let session: { at: number; p: Promise<SessionView> } | null = null;

export function getSession(): Promise<SessionView> {
  const now = Date.now();
  if (!session || now - session.at > 2000) {
    const p = getView<SessionView>('/api/ui/session');
    session = { at: now, p };
    p.catch(() => {
      if (session?.p === p) session = null;
    });
  }
  return session.p;
}
