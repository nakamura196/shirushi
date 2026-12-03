# Stage 1: Next → Vite SPA + Hono API (plan)

Status: **switched in production** (2026-11-13, version `6946dc9f-792f-4e29-aa41-2ecb6c18e776`; rollback target `ba462f7e`). Steps A–H complete; experiment note at `docs/notes/vite-spa.md`.
Branch `feat/vite-spa`, worktree `shiryo-studio.worktrees/vite-spa`, base `origin/main` 9dd71bd (PR #79 merged).

## Why

Measured in production (2026-11-13, `wrangler tail`): almost every page exceeds the
Workers free-tier 10 ms CPU limit (warm 6–30 ms, cold 50–126 ms, one source page 251 ms).
The cost is Next SSR + the OpenNext cold start (handler ~5.9 MB), not the database.
PR #78 showed the alternative: the same handler bodies on Hono cost 0–3 ms.
After this stage, **page loads do not invoke the Worker at all** (static assets), and every
API call runs on a small Hono Worker.

## Conditions (from the user, binding)

1. **URLs do not change** — pages, APIs, OAuth callbacks, static files.
2. **Nobody is logged out** — sessions issued by Next stay valid.
3. **One switch, instant rollback.**
4. **Docs are exported as static HTML.**
5. No production deploy without the user's approval.

## Target architecture

One Worker, **same name `shiryo-studio`**, same custom domains, same secrets, same database.

**The production database is Turso**, not D1: the Next Worker has the secret `TURSO_DATABASE_URL`, so
`web/src/storage/index.ts` uses `createTursoD1`. The D1 `shiryo-studio` is a stale copy (last write 2026-10-05,
some migrations missing). On 2026-11-14 the #78 Hono Worker was bound to that D1 and its saves failed; it was
fixed to choose the database the same way as the Next code (`fix/api-turso`). The new Worker has **no D1 binding**.

```
anno-studio.ldas.jp
 ├─ /api/*, /api-docs        → Worker (Hono)      run_worker_first
 └─ everything else          → static assets      (Worker not invoked)
      ├─ real files: /assets/*, /landing/*, /data/*, /docs/usage, /en/docs/usage
      └─ no match → index.html (SPA, not_found_handling = single-page-application)
```

- `web/` becomes a Vite + React app. Routing: React Router (library mode).
  i18n: `use-intl` (the core of next-intl — same messages, same `useTranslations` API).
- `workers/api` grows from 5 routes to the whole API. It keeps importing `web/src/{storage,auth,domain,lib,server}`
  (already Next-free since #78).
- Security headers for static files move to an assets `_headers` file.

### Why the same Worker name

`wrangler deploy` creates a new **version** of the Worker. Each version contains its own assets.
Rollback is `wrangler rollback <version-id>` — seconds, no DNS or certificate change, secrets untouched.
A new Worker name would mean swapping custom domains to switch and to roll back (slower, certificate re-issue).

## How each condition is met

### 1. URLs

| Kind | Today | After |
|---|---|---|
| 16 page types (`/`, `/projects/:id/...`, `/canvases/:id`, ...) | Next SSR, ja unprefixed, `/en/...` | Same paths as React Router routes (two trees: unprefixed = default locale, `/en/...`) |
| Unknown path (`[...rest]`) | 404 page, status 404 | Same 404 page rendered by the SPA, **status 200** (decision 2) |
| `/api/v1/*` (47 handlers, CLI + API keys) | Next route handlers | Hono, same paths, same JSON |
| `/api/w/v1/*` (hot APIs) | `shiryo-studio-api` Worker | Same; also served by the new Worker as an alias |
| `/api/auth/*` (Google / email login) | Next | Hono, same paths → Google redirect URIs stay registered as they are |
| `/api-docs`, `/api/openapi` | Next | Hono |
| `/docs/:slug` | Next SSR from embedded md | Static HTML files (see 4) |
| Files in `public/` | Next static | Vite `public/`, same paths |
| Legacy host `shiryo-studio.ldas.jp` → 308 | middleware | Zone redirect rule (decision 1) |

Locale behaviour to replicate: next-intl `localePrefix: 'as-needed'` with locale detection
(the `NEXT_LOCALE` cookie and `Accept-Language` may redirect `/` to `/en`). Before building, record
the current behaviour with `curl` (with and without cookie / header) and reproduce it in the SPA boot code,
keeping the same cookie name.

A route list test crawls every page pattern (both locales) on Next and on the SPA build and compares the final URL.

### 2. Login

The session is one HMAC-signed cookie (`auth/session-token.ts`, already shared with Hono in #78).
Kept identical: cookie name, secret (`SHIRYO_SESSION_SECRET` stays on the same Worker), payload format,
`HttpOnly / Secure / SameSite=Lax / Path / Max-Age`. The OAuth `state` cookies of the login flow are ported
verbatim, so a login that starts on Next and returns after the switch still completes.
Tests: a cookie produced by the Next code path is accepted by Hono (unit test), and on staging.

### 3. One switch, instant rollback

- **No database migration in this stage.** The old version must run against the same database.
  If one turns out to be unavoidable, it must be additive and work with both versions, applied before the switch.
- Before the switch: write down the current version ID (`wrangler deployments list`).
- Switch = one `wrangler deploy` at 100 % (no gradual rollout).
- Rollback = `wrangler rollback <old-id>`. Criteria: any 5xx increase, login failure, save failure,
  or a page that does not render, during the first hour of `wrangler tail`.
- Open tabs at switch time: API paths and shapes are unchanged, so an open editor keeps saving.
  Next's old `/_next/*` chunks disappear; a Next tab that navigates gets the SPA (hard navigation). The SPA itself
  reloads once on a chunk-load error, so later SPA deploys behave the same way. Switch at a low-traffic time.
- `shiryo-studio-api` (route `/api/w/*`) stays untouched during the switch, so the hot APIs do not move twice.
  It is retired after the new version has been stable for about two weeks.

### 4. Static docs

`scripts/build-docs.mjs` renders `docs/*.md` to HTML at build time:
`/docs/<slug>/index.html` and `/en/docs/<slug>/index.html`, with the site header and styles, readable without JavaScript.
The SPA links to them as normal links. The source stays `docs/*.md`.

## Work steps

Each step keeps the full test suite green. Steps A–B change nothing for users and could merge to main on their own.

- **A. Decouple the server code from Next.** `auth/session.ts` (uses `next/headers`) and `storage/index.ts`
  (uses `getCloudflareContext`) take the cookie / env from a request context instead. Next keeps working through a thin adapter.
- **B. Whole API on Hono.** Route handlers are already web-standard `(Request, { params })` via `lib/api.ts`;
  move them to `server/routes/*` (done: see Progress), keep a generated route table, and run both stacks in tests on the same requests
  (`lib/testing/route-harness.ts`). Includes auth routes, OpenAPI, `/api-docs`.
- **C. View endpoints for pages.** 13 pages load data in server components (e.g. canvas page: access check +
  chars + neighbours + source + comments in one `Promise.all`). Each gets one internal endpoint
  `/api/ui/<page>` that returns exactly what the server component computed now (reusing `lib/*-view.ts`),
  so a page is one request. Not listed in OpenAPI.
- **D. Vite SPA.** 45 client components move as they are. A shim module keeps the import surface of
  `@/i18n/routing` (`Link`, `useRouter`, `usePathname`, `redirect`; 36 files) and the 18 `next/navigation` uses,
  so most files change only their import line. `next/font/google` → self-hosted font file.
  Page server components become client pages with loaders calling C. `document.title` replaces `generateMetadata`.
  OCR web worker (`scripts/build-worker.mjs`) and onnxruntime assets go through Vite.
- **E. Static docs, `_headers`, legacy-host redirect, `wrangler.jsonc` (assets + Hono main).**
- **F. CI.** `ci.yml` builds the SPA and the Worker, runs web + `workers/api` tests, fails if the Worker bundle grows past a set size.
- **G. Staging.** A separate Worker `shiryo-studio-staging` with its own database (a Turso branch or a copy from a backup),
  email login. Checklist: route crawl vs Next, cookie carry-over, char save, koui claim, export, OCR, ja/en,
  legacy host, CPU per request in `wrangler tail`.
- **H. Switch (user approval)** → 1 h watch → keep or roll back. Write the experiment note
  (`docs/notes/vite-spa.md`: CPU before/after, what was rejected and why).
- **I. Cleanup after ~2 weeks:** remove Next, OpenNext, next-intl, the `/api/w` rewrites; retire `shiryo-studio-api`.

## Success criteria

- Page navigation: 0 Worker invocations for HTML/JS/CSS.
- API: p95 CPU < 10 ms, measured over real traffic for one day.
- No user reports of logout, broken links, or lost edits.

## Rejected

- **Gradual rollout (percentage versions):** conflicts with "one switch"; with two stacks live, a user could hit both within one session.
- **New Worker name + custom-domain swap:** rollback takes longer and touches certificates.
- **Static export from Next (`output: 'export'`):** keeps React Server Component machinery and Next's client router; pages that need data still need an API. Also discouraged by `~/git/CLAUDE.md` (Astro for publications, Next only for apps; static Next is avoided).
- **Keeping SSR on Hono (Hono JSX / React renderToString):** rendering is exactly the CPU we are removing.
- **Changing the database / paid Workers:** DB wait is not CPU; paid plan is excluded by policy.

## Decisions (settled by the user, 2026-11-13)

All four as recommended.

1. **Legacy host redirect: a zone redirect rule** on `ldas.jp` (`shiryo-studio.ldas.jp/*` → 308 to `anno-studio.ldas.jp`, path and query kept). Free and costs no Worker requests. Rejected: sending every request through the Worker first (counts against the daily request quota).
2. **Unknown URLs return status 200** with the in-app 404 page. Accepted; only crawlers can tell. Rejected: matching known page patterns in the Worker to send 404 (the Worker would run on page loads again).
3. **Staging gets its own database** (a Turso branch or a copy from a backup) and email login. Rejected: using the production database (staging saves would write real data).
4. **Vercel target: stop building it in stage 1.** Turso stays: it is the production database.

## Progress

### Step D — approach (decided 2026-11-13)

The SPA is built **next to** Next inside `web/` until step I. Next keeps building and running from the same files;
nothing for users changes until the switch (H).

- **Shims by bundler alias, not by editing imports.** `vite.config.ts` points `@/i18n/routing`, `next/navigation`,
  `next-intl`, `next-intl/server` at `src/spa/shims/*`. The client components keep their import lines, so the same
  file runs under Next and under Vite. The surface is small (measured): `Link` (24 files), `useRouter` (12:
  `push` ×8, `refresh` ×6, `replace` ×1 with `{ locale }`), `usePathname`, `useSearchParams` (1), `notFound` (13),
  `redirect` (4), `getTranslations` / `getLocale` / `setRequestLocale` (server pages), `useTranslations` / `useLocale` (1).
  `next-themes` has no Next dependency and is used as is.
- **One page body shared by both stacks.** Each page file is split into the data part (Next only: `requireX` + the view
  function) and a body `async function` that takes `{ view, locale, searchParams }` and returns JSX — the page's code from
  the point it has the view, moved verbatim. The body keeps calling `getTranslations` (in Vite that is the shim:
  `createTranslator` from `use-intl` over the already loaded messages). The Next page awaits the body; the SPA route
  loader fetches `/api/ui/...` (step C) and awaits the same body. This keeps the two from drifting while both exist.
  A guard test fails if a body imports `@/auth`, `@/storage`, `@/server` or `next/*`.
- **Router: React Router 8 data mode** (`createBrowserRouter`, loaders). `router.refresh()` → `revalidate()`;
  `notFound()` / `redirect()` in a loader → the 404 page / a client redirect. Two route trees: unprefixed (default
  locale) and `/en`.
- **Messages:** one chunk per locale (`import()` of `src/messages/<locale>`), loaded before the first render.
- **Header / Footer / WorkflowDiagram / layout** (server components today): the Header's data comes from
  `GET /api/ui/session`; the logout server action becomes `POST /api/auth/logout` (new Hono route, same `clearSession`).
- Order: D1 scaffolding + shims + layout + the canvas page end to end in `vite dev` (API proxied to `wrangler dev` of
  `workers/api`), checked in a browser. D2 the other pages (same pattern, can be split by file). D3 logout, locale
  detection on `/`, `document.title`, self-hosted Inter, OCR worker and onnxruntime assets. D4 guard test, build size.
- New dependencies (exact versions, older than two weeks, no install scripts): `react-router` 8.5.1;
  dev `vite` 8.3.5 (already present through vitest), `@vitejs/plugin-react` 6.1.2.

### Step A — done 2026-11-13 (branch `feat/vite-spa`, not merged)

- `web/src/server/request-context.ts` (new, Next-free): `requestContext()` returns `{ env, cookies() }`.
  Hono sets it per request with `runWithRequestContext()` (AsyncLocalStorage); Next registers a provider
  (`server/next-context.ts`) that reads `cookies()` and the Cloudflare bindings, as the code did before.
  `cookies()` is lazy, so choosing the database does not make a page dynamic.
  Also a web-standard cookie jar (`cookieJarFromRequest`) that writes `Set-Cookie` with the same attributes as Next.
- `auth/session.ts`, `storage/index.ts`, `lib/readings.ts` no longer import Next. The database choice
  (`repositoryFromEnv`) now lives only in `storage/index.ts`; `workers/api` uses it instead of its own copy.
  `getRepository()` throws if no database is configured (before, it built a repository over an undefined D1 binding).
- 20 Next entries (pages, Header, layout, auth routes and actions, `lib/api.ts`) import `server/next-context`.
  `next-context.guard.test.ts` fails if an entry that reaches session or storage code misses it.
- `workers/api`: context middleware on every route; the session-secret check moved there (fails closed on every path).
  New tests: `sessionUser()` from `@/auth` works inside a Hono request; the secret comes from the Worker binding,
  not `process.env`; `writeSession` / `clearSession` produce the expected `Set-Cookie`.
- Measured: web 871/871 tests, `workers/api` 20/20, `tsc` clean, `next build` OK (63 dynamic routes, static only
  `/_not-found` and `/icon.svg`). Worker bundle 378 KiB (85 KiB gz); the growth from 219 KiB is the libsql client
  added in #79 (~140 KB), step A adds a few KB. No `next/*` or `@opennextjs` in the Worker bundle.

### Step B — done 2026-11-13 (same branch, not merged)

- All 47 handlers moved with `git mv` from `src/app/{api,api-docs}/**/route.ts` to `src/server/routes/` (same tree, so
  relative imports and the 12 co-located route tests moved with them). They import the new Next-free `lib/api-route.ts`
  (the old `lib/api.ts` body); `lib/api.ts` is now only the Next adapter (`import '@/server/next-context'` + re-export).
- `scripts/gen-routes.mjs` (`npm run routes`) generates, from that tree, `server/routes/table.ts` (path, methods, module)
  and each Next entry `src/app/<same path>/route.ts` (one re-export line plus the Next context import, and
  `dynamic = 'force-dynamic'` where the handler had it). `routes-table.test.ts` fails if a generated file is stale, if a
  Next entry exports a different function than the table, or if anything under `server/routes` imports Next.
- The 4 login routes no longer use `next/headers` / `NextResponse`: cookies come from `requestContext()`, redirects from
  `server/http.ts` (`new Response` with a `Location`, same default 307; `Response.redirect` would have immutable headers).
  Cookie names, attributes and redirect targets are unchanged.
- `auth/login.ts` pulled next-intl in through `@/i18n/routing`. The locale list and default moved to `i18n/locales.ts`
  (no next-intl); `routing.ts` builds on it.
- `workers/api/src/app.ts` mounts the whole table: `/api/v1/*`, `/api/auth/*`, `/api/openapi`, `/api-docs`, and
  `/api/w/v1/*` as an alias of every `/api/v1/*` route (was 5 routes). Unsupported methods get 405 with `Allow`
  (Next does this); GET routes answer HEAD. Headers now match `next.config.ts` (adds `X-Frame-Options` and
  `frame-ancestors`); `Cache-Control: no-store` only when the handler set none.
- Both stacks on the same requests: `route-harness.ts` got `setRouteDispatcher()`. The `workers/api` vitest project
  `routes-via-hono` runs web's 12 route test files with a dispatcher that turns each direct call into an HTTP request
  through `createApp()` (path from the table, params filled in). The app is imported lazily so the tests' `vi.mock`
  of the database and session applies. Two tests call a GET handler with POST to test the project-key guard; over HTTP
  that is a 405 before the handler, so those two are called directly.
- Measured: web 875/875 tests, `workers/api` 164/164 (own tests incl. new ones for login, docs, 405, alias, headers;
  plus 136 route tests via Hono), both `tsc` clean, `next build` OK with all 47 API routes, lint 0 errors
  (the 18 warnings were already on main). Worker bundle **813 KiB (169 KiB gz)**, up from 378 KiB; no Next code in it.
  Wrangler inlines `NODE_ENV=production`, so cookies are `Secure` in the Worker as in Next.
- **Do not deploy `shiryo-studio-api` from this branch** before stage 1 is switched: it would grow the hot Worker to the
  whole API (harmless by routes, but a larger cold start), against "stays untouched during the switch".
- Not ported (no user impact found): Next's automatic `OPTIONS` answer (Hono returns 405; the API is same-origin, no CORS).
- Note for step E: `NEXT_PUBLIC_DEFAULT_LOCALE` is unset in `.env.production` (default ja). If it is ever set, the new
  Worker must get the same value (wrangler `vars` or `define`), or the login redirect would pick the wrong locale.

### Step C — done 2026-11-13 (same branch, not merged)

- One view function per page in `web/src/lib/views/` and one endpoint `GET /api/ui/...` per page, 11 in all:
  `canvases/{id}`, `canvases/{id}/gallery`, `projects/{id}`, `projects/{id}/{review,search,export,guidelines,add,koui-admin}`,
  `projects/{id}/sources/{sourceId}`, `session` (header and login). Home, the project list and the account page
  already had `/api/v1/home`, `/api/v1/projects`, `/api/v1/me` and are left as they are.
- **The Next page calls the same view function as the endpoint**, so the two cannot drift. Only data goes out:
  no translated labels, no hrefs. The page resolves the task, vocabulary and labels in the viewer's language.
  Worker names are hidden inside the view (`lib/worker-names.ts`), before the data leaves the server.
- `views/access.ts`: `ViewAccess { repo, user, project, role }` (what `requireProject` / `requireCanvas` and
  `requireProjectRole` / `requireCanvasRole` both give) and `viewerFlags()` → `{ role, canEdit, canReview, isOwner, seesMembers }`,
  sent with every view. Minimum role is the page's (viewer; editor for add; owner for koui-admin).
- Pages with two screens return a union on `kind` (`koui` / `editor`, `koui` / `list`, `koui` / `canvases`).
- Query parameters that select data are parsed by one function shared by the page and the endpoint:
  `projects/{id}` takes `view=all`, `q`, `stage`, `page`, `f0`, `f1`, … (one per facet); `sources/{sourceId}` takes `page`, `view=all`;
  `search` takes `q`, `text`, `kind`, `provenance`, `source`, `approved` (only the form's initial state).
- Owner-only parts of the project view (members, invites, facet candidates, canvas labels, project keys) are empty arrays for others;
  recent work is null for non-members. `session` sends `{id, name, email, picture, isAdmin}` of the viewer only, not `googleSub` or
  the session version; its unread count still falls back to 0 if the database fails (a header must not break every page).
- Not in OpenAPI: `/api/ui/*` is for the app's own pages and may change with them.
- Measured: web 929/929 tests, `workers/api` 218/218 (the 11 new route test files, 41 tests, also run through Hono), both `tsc` clean,
  lint 0 errors (the 18 warnings were already there), `next build` OK with all 11 `/api/ui` routes, 58 handlers in the table.
  Worker bundle 838 KiB (176 KiB gz), up from 813 KiB.
- Not checked: the pages were not opened in a browser. The page edits only move where the data comes from; the JSX is unchanged.
  Check in step G (staging) or with `next dev` before merging.

### Step D1 — done 2026-11-13 (same branch, not merged)

- `web/vite.config.ts`, `web/index.html`, `src/spa/` (boot, routes, loaders, shims). `npm run spa:dev` / `spa:build` (→ `dist-spa/`, gitignored).
  New deps: `react-router` 8.5.1, dev `vite` 8.3.5, `@vitejs/plugin-react` 6.1.2 (exact; `npm audit` no high).
- Browser `process.env.*`: only `NEXT_PUBLIC_*` and `SHIRYO_SITE_{NAME,DESC}_*` are defined (from `.env.production` / the environment).
- Split so far: canvas page (`canvases/[id]/body.tsx`) and the header (`components/layout/HeaderBody.tsx`). Footer and
  `not-found.tsx` were reusable as they are. The Next files now only fetch data and call the body.
- New route `POST /api/auth/logout` (same `logout()`; 403 if the Origin is another site), 59 handlers in the table.
- **Bug found and fixed in the browser:** Next remounts a page when a path segment changes; the SPA reused it, so
  after `.` (next canvas) the editor still showed the previous canvas's annotations. `Page` is now keyed on the pathname.
- Checked in Chrome against a local copy of the 2026-10-25 backup (`scripts/spa-dev-local.zsh`: `turso dev` + `wrangler dev`
  of `workers/api` + Vite): header with login and unread badge, editor with OpenSeadragon and annotations, client-side
  next-canvas without a page load, full reload, no console errors.
- Measured: web 929/929, `workers/api` 218/218, both `tsc` clean, `next build` OK, lint 0 errors. SPA build: main chunk
  509 kB (159 kB gz), OpenSeadragon 348 kB, messages one chunk per fragment and locale. No server code in the bundle
  (checked for libsql, `node:` modules, the session secret name).
- Next (D2): the other pages, same pattern (`body.tsx` + a route in `src/spa/routes.tsx`); lazy-load page modules to
  shrink the main chunk. Then D3 (locale detection on `/`, `NEXT_LOCALE`, `document.title`, Inter, OCR worker, onnxruntime) and D4 (guard test).

### Step D2 — done 2026-11-13 (same branch, not merged)

- All 13 remaining pages split into `page.tsx` (Next: access check + view function) and `body.tsx` (shared): home, project list,
  account, login, project, source, review, search, export, guidelines, add, koui-admin, gallery. The JSX moved verbatim; page CSS
  imports moved into the bodies. Docs pages stay for step E (static).
- `src/spa/routes.tsx`: one route per page; each loader `import()`s its body, so every page is its own chunk.
  Main chunk 509 kB → 350 kB (159 → 111 kB gz). Query strings are forwarded to the views that parse them (project, source, search).
- Home, project list and account use `/api/v1/home`, `/api/v1/projects` (`?scope=all` only for admins, decided from the session),
  `/api/v1/me`. `getSession()` in `src/spa/load.ts` shares one `GET /api/ui/session` between the header and the page loaders
  (home needs `emailLoginEnabled`, login and the project list need the user). Signed-out → `/` on 401 for the project list and
  account (as Next's `redirect`); signed-in on `/login` → `/projects`.
- Checked in Chrome on the 2026-10-25 backup, client-side navigation through all 13 pages + `?view=all`, `?page=2`, `/en`
  full load, unknown URL (404), signed-out redirects, a private project signed out (404). No console errors.
  **Not checked:** koui screens (the backup has no koui project) — check in step G.
- Measured: web 929/929, `workers/api` 218/218, `tsc` clean, lint 0 errors, `next build` OK, SPA build has no server code
  (grep for libsql, `node:`, secret names).
- Next: D3 (locale detection on `/`, `NEXT_LOCALE`, `document.title`, Inter, OCR worker, onnxruntime), D4 (guard test for body imports).

### Step D3 — done 2026-11-13 (same branch, not merged)

- **Locale, measured first.** Production (Next + next-intl 4.13 middleware) recorded with curl on 2026-11-13. The plan said
  "redirect `/`", but Next detects on **every unprefixed page**: the `NEXT_LOCALE` cookie, else Accept-Language, else ja;
  en → 307 to `/en<path><query>`. The cookie wins over the header. `/ja/...` → 307 to the unprefixed path. `/en/...` is always en.
  The cookie (`Path=/; SameSite=lax`, session) is written only when it holds another locale, or when there is none and
  Accept-Language would pick another one. `src/spa/locale.ts` does the same before the first render (`navigator.languages`
  for Accept-Language; query and hash kept); `locale.test.ts` replays the 26 recorded requests (32 tests).
- Language switch (`Link locale=` / `router.replace(..., { locale })` in the shim) writes the cookie before the page load,
  as next-intl does. Without it, switching back to ja was sent back to `/en` by the cookie.
- `document.title` and `<meta name="description">` from `getMetadata(locale)` at boot. No page overrides the title in Next.
- **Inter self-hosted**: the 7 subset files `next build` had downloaded (`src/spa/fonts/`, 219 KB, loaded by unicode-range),
  the same rules, next/font's Arial fallback with metric overrides, latin preloaded, OFL.txt. Class `font-inter` on `<body>`.
- **OCR worker and onnxruntime need no Vite bundling.** The worker is prebuilt by `scripts/build-worker.mjs` into `public/workers/`
  (both `spa:*` scripts run it; Vite copies `public/`), and onnxruntime is imported from jsDelivr at run time (`inference/ort.ts`).
- **Dev proxy bug found:** every write through `vite dev` / `vite preview` was refused as cross-site (403, "別のサイトからの送信は
  受け付けません"): wrangler dev sees its own host, not the page's. The proxy now sends `X-Forwarded-Host` (`xfwd`). Only the
  local setup was affected; D1/D2 checks had only read.
- Checked in Chrome on `vite preview` of the build (2026-10-25 backup): no cookie + en browser → `/en/login?x=1#h`, no cookie
  written; switch to 日本語 → `/login?x=1`, cookie ja, stays; `/ja/login?y=2` → `/login?y=2`; titles ja/en; Inter loaded; editor
  on 歴代亀鑑: models download, "文字を自動で探す" runs, result saved (PUT 200).
- Measured: web 961/961, `workers/api` 218/218, both `tsc` clean, lint clean, SPA build has no server code.
- **For step E:** static `/docs/<slug>` files are served without the SPA, so they get no locale detection (Next redirected
  `/docs/usage` to `/en/docs/usage` for en browsers). `index.html` links `/icon.svg`, which is not in `public/` yet (Next serves it
  from `app/icon.svg`).
- Next: D4 (guard test for body imports, build size).

### Step D4 — done 2026-11-13 (same branch, not merged)

- **Guard test** `src/spa/server-free.guard.test.ts`. Starts from every SPA file (`src/spa/**`), every `body.tsx` and
  `HeaderBody.tsx`, follows runtime imports **transitively** with the same aliases as `vite.config.ts` (TypeScript parser;
  `import type` and all-`type` bindings are skipped, dynamic `import('...')` is followed), and fails on anything under
  `src/{auth,server,storage,lib/views}` (except `storage/types.ts`), `lib/api*.ts`, `lib/readings.ts`, or the packages
  Next, next-intl, OpenNext, libsql, Hono, `server-only`, `node:*`. The failure message prints the import chain.
  The plan said "a body imports"; direct imports only would miss a component that imports server code.
- **It found one:** the project body imported three constants (`SOURCES_PER_PAGE`, `RECENT_DAYS`, `RECENT_CAP`) as values from
  `lib/views/project.ts`. Tree shaking had kept the rest of that module out of the build, so the earlier grep of the bundle
  was clean, but one more value import would have pulled the view (and through it the repository code) in. Moved to
  `lib/project-limits.ts`; `lib/views/project.ts` re-exports them.
- **Build check** `scripts/check-spa-build.mjs` (`npm run spa:check`; `spa:build` runs it after `vite build`). Ground truth
  from the source maps (the modules Vite actually bundled): same forbidden list; no secret or binding names in the JS
  (`SHIRYO_SESSION_SECRET`, `TURSO_*`, `GOOGLE_CLIENT_SECRET`, `getCloudflareContext`); no `node:` imports.
  Checked that it fails on a copy of the build with a server module added to a source map and a secret name added to a chunk.
- **Sizes (gzip), budgets in the script** (measured + ~10%; raise them on purpose in that file):
  first load (entry JS + preloads + CSS, from `index.html`) **119.9 kB**, budget 132; all JS in `dist-spa` **340.7 kB**, budget 375.
  Biggest: entry 107.5 kB (react-dom, react-router, react-icons, use-intl), OpenSeadragon 84.9 kB (editor only),
  editor body 40 kB, OCR worker 8.2 kB. `dist-spa` is 9.0 MB, of which 6.6 MB are source maps and 0.8 MB `data/unihan-jiten.json`.
- **For step E:** decide whether to publish the source maps (they show the source; the repository is private). If not,
  keep them out of the upload but still generate them for this check (or run the check before deleting them).
  Step F should run `npm run spa:build` in CI so the check gates PRs.
- Measured: web 965/965 (4 new), `workers/api` 218/218, both `tsc` clean, lint clean, `next build` OK.
- Next: step E (static docs, `_headers`, legacy-host redirect, `wrangler.jsonc` with assets + Hono main).

### Step E — done 2026-11-13 (same branch, not merged; nothing deployed)

- **Static docs** `web/scripts/build-static-docs.mjs` (run by `spa:build` after `vite build`): the docs page was split into
  `page.tsx` + `body.tsx` like the other pages, and the SPA got a `docs/:slug` route. The script bundles the same body for Node
  with esbuild (only `Link` replaced by a plain link, `scripts/static-docs/routing.tsx`), renders it into the SPA's `index.html`
  inside `#root`, adds the docs chunk's CSS from the Vite manifest, and writes `docs/usage.html` and `en/docs/usage.html`.
  Readable without JavaScript; with JavaScript the SPA boots as on any page (locale rule, then the route renders the same body with
  the real header and login state). `usage.html`, not `usage/index.html`: with `html_handling: auto-trailing-slash` the latter
  would 307 `/docs/usage` to `/docs/usage/`. The title stays the site title (Next sets no per-page title either).
- **Size:** the docs chunk is 57 kB gzip (react-markdown + remark-gfm + the text; Next rendered it on the server), loaded only on
  `/docs/*`. All-JS budget raised on purpose 375 → 440 (now 397.7). First load 121.4 kB (budget 132).
- **`web/public/_headers`:** the five headers of `next.config.ts headers()` on `/*`; `/assets/*` immutable for a year (hashed names).
  The API's own headers stay in `workers/api/src/app.ts`.
- **Source maps: not published** (decision taken here, same as Next today, which ships no browser maps). `sourcemap: 'hidden'`
  (no `sourceMappingURL` in the JS) and `web/public/.assetsignore` drops `assets/*.map` and `.vite/` from the upload; the build
  check still reads them. `public/workers/segment.worker.js.map` stays published, as on Next.
- **`/icon.svg`:** Next serves `src/app/icon.svg` by file convention; the SPA build had no such file (index.html linked it). A small
  Vite plugin now emits it.
- **Legacy host:** `web/scripts/legacy-redirect-rule.zsh <1Password item>` [--apply] creates a zone Single Redirect rule
  (`http.host eq "shiryo-studio.ldas.jp"` → 308 `https://anno-studio.ldas.jp` + path, query kept). Not run yet: it changes the
  production zone and needs a token with the redirect-rule permission (check with `audit-tokens.zsh --zone ldas.jp`). It gives the
  same answer as the middleware, so it can be created any time before the switch, and **must** exist before it (otherwise the
  legacy host serves the SPA directly). Hono also 308s legacy-host API requests itself (fallback; test in `app.test.ts`).
- **`workers/api/wrangler.studio.jsonc`:** Worker `shiryo-studio` (same name), `main` = Hono, assets `../../web/dist-spa` with
  `run_worker_first: ["/api/*", "/api-docs"]`, `not_found_handling: single-page-application`, same custom domains, no D1, vars of
  `web/wrangler.jsonc` minus `NEXT_PUBLIC_*`. Secrets are on the Worker already. `wrangler deploy --dry-run` OK.
- **Regression check, local** (`wrangler dev --config wrangler.studio.jsonc` on the spa-dev-local Turso): `/`, `/en`, `/docs/usage`,
  `/en/docs/usage`, `/icon.svg`, `/landing/*`, `/data/*`, `/workers/*` 200 with the right types; unknown page paths 200 (decision 2);
  `/docs/usage/` → `/docs/usage` (Next 308, assets 307); `/api/v1/me` 401 JSON, `/api/openapi`, `/api-docs` 200, `/api/nope` 404 JSON;
  `assets/*.map`, `.vite/manifest.json`, `_headers` not served (SPA fallback). Security headers on static and API responses.
  Differences from Next, all by design: `/ja/...` and the locale redirects happen in the browser (Next: 307); `/docs/nope` 200.
- Tests: web 965/965, `workers/api` 29/29 in app.test (new legacy test), `tsc` clean, lint 0 errors, `next build` OK.
- **Found while comparing with production (2026-11-13, ~20:45 local):** the Next Worker now answers many page requests with
  **503 `error code: 1102`** (Worker exceeded its CPU limit): 10 tries each — `/` 9 failed, `/en` 6, `/docs/usage` 8,
  `/projects` 2; `/api/v1/me` and static files 0. The risk noted at stage 0 ("Cloudflare may start enforcing the limit") is now real.
- Next: step F (CI), G (staging). The browser check of the docs page (styles without JS, re-render with JS) is still to do.

### Step G — started 2026-11-13 (minimal staging, deployed; production untouched)

- `workers/api/wrangler.staging.jsonc` + `web/scripts/staging.zsh setup|deploy|cookie|refresh`. Worker `shiryo-studio-staging`
  at https://shiryo-studio-staging.na-kamura-1263.workers.dev (version 8b8025aa), DB Turso `anno-studio-staging`
  (`turso db create --from-db anno-studio`, a copy of production), own session secret (1Password `shiryo-studio staging session secret`).
  Login on staging: minted session (`staging.zsh cookie`); Google / email login are registered for the production domain only.
- Checked with curl: `/`, `/en`, `/docs/usage`, `/en/docs/usage`, `/projects`, `/icon.svg`, unknown path → 200; `/api/v1/me` 401
  without cookie, 200 with; `/api/ui/projects/<koui>`, `/api/ui/canvases/<id>` 200; koui claim POST/DELETE 200.
- Still to do: browser check (pages render, char save from the editor, export, OCR), `wrangler tail` CPU per request,
  legacy-redirect rule (needs token + approval). Production version before the switch: **ba462f7e** (rollback target).
- 2026-11-13 (later): char save 200 on `/api/v1/chars/:id` and `/api/w/v1/chars/:id` (the staging Worker serves `/api/w` itself).
  `wrangler tail` on staging, 3 rounds, CPU ms: me 2–3, ui/session 2–4, ui/project 5–6, ui/canvas 7–9, canvas chars 0,
  ui/koui-admin 5–15, ui/export 3–5; `/` produced **no** Worker invocation (static). Browser, logged out: `/` → `/en`
  (English browser, as on Next), top page and `/en/docs/usage` render, no console errors. Logged-in browser check not done
  (the minted staging session was not put into the browser).
- Legacy redirect rule: **no token in 1Password has the redirect-rule permission** (`audit-tokens.zsh --zone ldas.jp`, column 転送
  all 不可). Tokens cannot be made from the CLI → the rule is created in the dashboard, or a token is made there for the script.
- 2026-11-13: **legacy redirect rule created** on zone ldas.jp (ref `anno-studio-legacy-host`, 308, query kept) from the logged-in
  dashboard (`web/scripts/legacy-redirect-rule.console.js`, same rule as the zsh script). The existing rule
  (browser.ldas.jp → musubi.ldas.jp, 301) was kept and still works. Checked: `shiryo-studio.ldas.jp/projects?x=1` and `/api/v1/me`
  → 308 to the same path on anno-studio.ldas.jp. Undo: remove the rule in Rules → Redirect Rules.
- Ready for H: production rollback target **ba462f7e**. Awaiting the user's approval to deploy `wrangler.studio.jsonc`.

### Step H — switched 2026-11-13 (~23:24 local)

- Deployed `workers/api/wrangler.studio.jsonc` after `npm run spa:build` (160 assets, Worker bundle 839.76 KiB / 176.22 KiB gz, startup 11 ms).
- Deployed version: **`6946dc9f-792f-4e29-aa41-2ecb6c18e776`** (rollback target: **`ba462f7e`**).
- Immediate checks on `anno-studio.ldas.jp`: `/`, `/en`, `/docs/usage`, `/en/docs/usage`, `/projects/f0bac1fe-bf0d-4795-bad8-7f6267b5eb51` (10/10 tries), `/ja/projects/f0bac1fe-bf0d-4795-bad8-7f6267b5eb51/guidelines`, `/icon.svg` all 200; `/api/ui/session` 200, `/api/v1/home` 200, `/api/v1/me` 401; `shiryo-studio.ldas.jp/projects?x=1` → 308.
- `wrangler tail shiryo-studio`: `/` and `/projects/...` produced **0 Worker invocations**; `/api/ui/session` 0 ms, `/api/v1/home` 1 ms, `/api/v1/me` 0 ms (all `outcome=ok`).
- User verified the logged-in browser screen on `anno-studio.ldas.jp/projects/f0bac1fe-bf0d-4795-bad8-7f6267b5eb51`.
- **Step F completed (2026-11-13):** `.github/workflows/ci.yml` runs `npm audit --audit-level=high` and `npm run spa:build` in `web`, and `npm run build:check` in `workers/api` (`workers/api/scripts/check-worker-build.mjs`). Inspecting `dist/index.js.map` caught `web/src/lib/metadata.ts` transitively importing `./api` (`server/next-context.ts`), which had pulled `next`, `react`, and `@opennextjs/cloudflare` into the Worker bundle; switching it to `./api-route` reduced the Worker bundle from **839.8 KiB (176.2 KiB gz)** to **651.3 KiB (144.1 KiB gz)** (budget 750 KiB / 165 KiB gz).
- Experiment note written at `docs/notes/vite-spa.md`.
- Left for later: cleanup of `shiryo-studio-staging` / `anno-studio-staging` when no longer needed, and Step I (~2 weeks after cutover).
