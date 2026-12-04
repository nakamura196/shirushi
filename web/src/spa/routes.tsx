/**
 * The SPA's routes: the same paths as `src/app/[locale]/**` (without the locale, which is the basename).
 * Each page: fetch its view, then the page body shared with Next.
 */

import { Fragment } from 'react';
import { Outlet, useLoaderData, useLocation, useNavigation, type RouteObject } from 'react-router';

import Footer from '@/components/layout/Footer';
import { HeaderBody } from '@/components/layout/HeaderBody';
import { getPathname } from '@/i18n/routing';
import type { AccountView } from '@/lib/account-view';
import type { HomeView } from '@/lib/home-view';
import type { ProjectList } from '@/lib/projects-view';
import type { CanvasView } from '@/lib/views/canvas';
import type { AdminProjectsView, AdminUsersView } from '@/lib/views/admin-overview';
import type { AddView } from '@/lib/views/add';
import type { ExportView } from '@/lib/views/export';
import type { GalleryView } from '@/lib/views/gallery';
import type { GuidelinesView } from '@/lib/views/guidelines';
import type { HoldDetailView, HoldsView } from '@/lib/views/holds';
import type { KouiAdminView } from '@/lib/views/koui-admin';
import type { ProjectView } from '@/lib/views/project';
import type { ReviewView } from '@/lib/views/review';
import type { SearchView } from '@/lib/views/search';
import type { SourceView } from '@/lib/views/source';
import { NotFoundError } from './errors';
import { RedirectError } from './errors';
import { getSession, getView, pageLoader, type PageArgs, type PageData } from './load';

/**
 * Keyed on the path: Next remounts a page when a path segment changes (e.g. /canvases/a → /canvases/b)
 * but keeps it across query changes. Without the key the editor kept the previous canvas's annotations.
 */
function Page() {
  const { pathname } = useLocation();
  return <Fragment key={pathname}>{(useLoaderData() as PageData).element}</Fragment>;
}

/** A thin bar while a navigation is loading its view (Next showed nothing; a slow view looked stuck). */
function NavigationBar() {
  const busy = useNavigation().state !== 'idle';
  return (
    <div
      aria-hidden
      className={`fixed inset-x-0 top-0 z-[60] h-0.5 bg-brand-600 transition-opacity ${busy ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}

function Layout() {
  const { header, footer } = useLoaderData() as { header: React.ReactNode; footer: React.ReactNode };
  return (
    <>
      <NavigationBar />
      {header}
      <Outlet />
      {footer}
    </>
  );
}

async function logout(locale: string): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  // A full load, as after Next's server action: every view changes with the session.
  window.location.assign(getPathname({ href: '/', locale }));
}

/** `''` is the top page (an index route). */
const page = (path: string, load: Parameters<typeof pageLoader>[0]): RouteObject =>
  path === ''
    ? { index: true, loader: pageLoader(load), Component: Page }
    : { path, loader: pageLoader(load), Component: Page };

/** The props every page body takes. */
const body = <V,>(view: V, a: PageArgs) => ({ view, locale: a.locale, searchParams: a.searchParams });

const id = (a: PageArgs) => encodeURIComponent(a.params.id);

/** `/api/ui/<path>`, with the page's query string when the view parses it. */
const ui = (a: PageArgs, path: string, withQuery = false) => `/api/ui/${path}${withQuery ? a.url.search : ''}`;

/** Pages only for signed-in users: like the Next pages, a 401 goes to the top page, not the 404 page. */
const signedIn = (a: PageArgs) => ({ unauthorized: `/${a.locale}` });

export function routes(locale: string): RouteObject[] {
  return [
    {
      id: 'root',
      Component: Layout,
      loader: async ({ request }) => {
        const session = await getSession();
        if (request.signal.aborted) throw request.signal.reason;
        const [header, footer] = await Promise.all([
          HeaderBody({ session, logout: () => logout(locale) }),
          Footer(),
        ]);
        return { header, footer };
      },
      // The header's unread count and login state: refresh when a page asks (router.refresh), not on every click.
      shouldRevalidate: ({ formMethod, defaultShouldRevalidate, currentUrl, nextUrl }) =>
        formMethod !== undefined || currentUrl.href === nextUrl.href ? defaultShouldRevalidate : false,
      children: [
        page('', async (a) => {
          const { HomePageBody } = await import('@/app/[locale]/body');
          const [view, session] = await Promise.all([getView<HomeView>('/api/v1/home', a.signal), getSession()]);
          return HomePageBody({ ...body(view, a), emailLoginEnabled: session.emailLoginEnabled });
        }),
        page('login', async (a) => {
          const { LoginPageBody } = await import('@/app/[locale]/login/body');
          const view = await getSession();
          if (view.user) throw new RedirectError(`/${a.locale}/projects`);
          return LoginPageBody(body(view, a));
        }),
        page('account', async (a) => {
          const { AccountPageBody } = await import('@/app/[locale]/account/body');
          return AccountPageBody(body(await getView<AccountView>('/api/v1/me', a.signal, signedIn(a)), a));
        }),
        page('projects', async (a) => {
          const { ProjectsPageBody } = await import('@/app/[locale]/projects/body');
          const { user } = await getSession();
          if (!user) throw new RedirectError(`/${a.locale}`);
          const view = await getView<ProjectList>('/api/v1/projects', a.signal, signedIn(a));
          return ProjectsPageBody({ ...body(view, a), user });
        }),
        // Site admins only: any other visitor gets the 404 page (the API answers 404).
        page('admin', async (a) => {
          throw new RedirectError(`/${a.locale}/admin/projects`);
        }),
        page('admin/projects', async (a) => {
          const { AdminProjectsPageBody } = await import('@/app/[locale]/admin/body');
          return AdminProjectsPageBody(body(await getView<AdminProjectsView>('/api/ui/admin/projects', a.signal), a));
        }),
        page('admin/users', async (a) => {
          const { AdminUsersPageBody } = await import('@/app/[locale]/admin/body');
          return AdminUsersPageBody(body(await getView<AdminUsersView>('/api/ui/admin/users', a.signal), a));
        }),
        page('projects/:id', async (a) => {
          const { ProjectPageBody } = await import('@/app/[locale]/projects/[id]/body');
          // The query selects data (view, q, stage, page, f0, f1, …): forward it as is.
          return ProjectPageBody(body(await getView<ProjectView>(ui(a, `projects/${id(a)}`, true), a.signal), a));
        }),
        // Members and settings: the project view, always as the list (?view=all: koui projects too).
        // The bodies send non-members / non-owners to the 404 page.
        page('projects/:id/members', async (a) => {
          const { MembersPageBody } = await import('@/app/[locale]/projects/[id]/members/body');
          return MembersPageBody(body(await getView<ProjectView>(ui(a, `projects/${id(a)}?view=all`), a.signal), a));
        }),
        page('projects/:id/settings', async (a) => {
          const { SettingsPageBody } = await import('@/app/[locale]/projects/[id]/settings/body');
          return SettingsPageBody(body(await getView<ProjectView>(ui(a, `projects/${id(a)}?view=all`), a.signal), a));
        }),
        page('projects/:id/settings/:section', async (a) => {
          const { SettingsSectionPageBody } = await import('@/app/[locale]/projects/[id]/settings/[section]/body');
          const view = await getView<ProjectView>(ui(a, `projects/${id(a)}?view=all`), a.signal);
          return SettingsSectionPageBody({ ...body(view, a), section: a.params.section ?? '' });
        }),
        page('projects/:id/sources/:sourceId', async (a) => {
          const { SourcePageBody } = await import('@/app/[locale]/projects/[id]/sources/[sourceId]/body');
          const path = `projects/${id(a)}/sources/${encodeURIComponent(a.params.sourceId)}`;
          return SourcePageBody(body(await getView<SourceView>(ui(a, path, true), a.signal), a));
        }),
        page('projects/:id/review', async (a) => {
          const { ReviewPageBody } = await import('@/app/[locale]/projects/[id]/review/body');
          return ReviewPageBody(body(await getView<ReviewView>(ui(a, `projects/${id(a)}/review`), a.signal), a));
        }),
        page('projects/:id/search', async (a) => {
          const { SearchPageBody } = await import('@/app/[locale]/projects/[id]/search/body');
          return SearchPageBody(body(await getView<SearchView>(ui(a, `projects/${id(a)}/search`, true), a.signal), a));
        }),
        page('projects/:id/export', async (a) => {
          const { ExportPageBody } = await import('@/app/[locale]/projects/[id]/export/body');
          return ExportPageBody(body(await getView<ExportView>(ui(a, `projects/${id(a)}/export`), a.signal), a));
        }),
        page('projects/:id/guidelines', async (a) => {
          const { GuidelinesPageBody } = await import('@/app/[locale]/projects/[id]/guidelines/body');
          return GuidelinesPageBody(body(await getView<GuidelinesView>(ui(a, `projects/${id(a)}/guidelines`), a.signal), a));
        }),
        page('projects/:id/holds', async (a) => {
          const { HoldsPageBody } = await import('@/app/[locale]/projects/[id]/holds/body');
          return HoldsPageBody(body(await getView<HoldsView>(ui(a, `projects/${id(a)}/holds`), a.signal), a));
        }),
        page('projects/:id/holds/:holdId', async (a) => {
          const { HoldPageBody } = await import('@/app/[locale]/projects/[id]/holds/[holdId]/body');
          const path = `projects/${id(a)}/holds/${encodeURIComponent(a.params.holdId)}`;
          return HoldPageBody(body(await getView<HoldDetailView>(ui(a, path), a.signal), a));
        }),
        page('projects/:id/add', async (a) => {
          const { AddPageBody } = await import('@/app/[locale]/projects/[id]/add/body');
          return AddPageBody(body(await getView<AddView>(ui(a, `projects/${id(a)}/add`), a.signal), a));
        }),
        page('projects/:id/koui-admin', async (a) => {
          const { KouiAdminPageBody } = await import('@/app/[locale]/projects/[id]/koui-admin/body');
          return KouiAdminPageBody(body(await getView<KouiAdminView>(ui(a, `projects/${id(a)}/koui-admin`), a.signal), a));
        }),
        // anno's /item?manifest=X&canvas=Y maps here (a redirect rule /item -> /open). Runs POST /api/v1/open in the browser.
        page('open', async (a) => {
          const { OpenPageBody } = await import('@/app/[locale]/open/body');
          return OpenPageBody({ locale: a.locale, searchParams: a.searchParams });
        }),
        page('canvases/:id', async (a) => {
          const { CanvasPageBody } = await import('@/app/[locale]/canvases/[id]/body');
          return CanvasPageBody(body(await getView<CanvasView>(ui(a, `canvases/${id(a)}`), a.signal), a));
        }),
        // Place-point review item screen (workflow 'geo'): no view to fetch, the screen reads /api/v1 itself.
        page('geo-items/:id', async (a) => {
          const { GeoItemPageBody } = await import('@/app/[locale]/geo-items/[id]/body');
          return GeoItemPageBody({ id: a.params.id, locale: a.locale, searchParams: a.searchParams });
        }),
        page('canvases/:id/gallery', async (a) => {
          const { GalleryPageBody } = await import('@/app/[locale]/canvases/[id]/gallery/body');
          return GalleryPageBody(body(await getView<GalleryView>(ui(a, `canvases/${id(a)}/gallery`), a.signal), a));
        }),
        // Also written as static HTML (scripts/build-static-docs.mjs): a full load gets that file, readable
        // without JavaScript, and the SPA then renders this route over it.
        page('docs/:slug', async (a) => {
          const { DocPageBody } = await import('@/app/[locale]/docs/[slug]/body');
          return DocPageBody({ slug: a.params.slug, locale: a.locale });
        }),
        // Notices: the content is in the bundle (src/content/news.ts), so no view to fetch.
        page('news', async (a) => {
          const { NewsListPageBody } = await import('@/app/[locale]/news/body');
          return NewsListPageBody({ locale: a.locale });
        }),
        page('news/:id', async (a) => {
          const { NewsItemPageBody } = await import('@/app/[locale]/news/[id]/body');
          return NewsItemPageBody({ id: a.params.id, locale: a.locale });
        }),
        page('*', async () => {
          throw new NotFoundError();
        }),
      ],
    },
  ];
}
