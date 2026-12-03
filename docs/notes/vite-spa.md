# Migrating Anno Studio from Next.js SSR to a Vite SPA + Hono Worker

## 2026-11-13 — Production CPU measurements and architecture decision

Anno Studio (`anno-studio.ldas.jp`, Worker `shiryo-studio`) runs on the Cloudflare Workers free tier (10 ms CPU time limit per invocation; I/O wait such as database network round-trips does not count toward CPU).

### Measurements before migration (Next.js 16 + OpenNext 1.20)

- Sampled 5 minutes of production traffic with `wrangler tail shiryo-studio` (37 requests):
  - Warm SSR page renders: **6–30 ms CPU**
  - Cold starts: **50–126 ms CPU**
  - Heavy source listing page: **251 ms CPU**
- Top and documentation pages with no database queries also exceeded 10 ms CPU, isolating the bottleneck to Next.js server rendering and OpenNext bundle initialization (`handler.mjs` ~5.9 MB uncompressed) rather than database queries.
- Later on 2026-11-13 (~20:45 local), Cloudflare began enforcing the CPU cap on `shiryo-studio`, returning HTTP 503 (`Error 1102: Worker exceeded resource limits`) on page loads:
  - 10 requests per path with `curl`: `/` failed **9/10**, `/docs/usage` **8/10**, `/en` **6/10**, `/projects` **2/10**, `/projects/f0bac1fe-bf0d-4795-bad8-7f6267b5eb51` **8–10/10**.
  - Static files and small API endpoints had **0/10** failures.

### Stage 0 probe: hot editor APIs on Hono (PR #78, PR #79)

- Before moving pages, the five highest-frequency editor endpoints (`PATCH`/`DELETE` char, `POST`/`DELETE` koui claim, `GET` canvas revision) were mounted on a separate Hono Worker (`shiryo-studio-api` on `/api/w/*`, 219 KiB raw / 52 KiB gzip before adding `@libsql/client`, 378 KiB / 85 KiB gzip after).
- Measured on production (`GET /api/w/v1/canvases/:id/revision` → 401):
  - Hono Worker: **3 ms CPU cold, 0–1 ms warm** (`curl` wall time ~70 ms)
  - Next Worker on `/api/v1/...`: **5–10 ms CPU** (`curl` wall time 130–590 ms)
- **Pitfall caught in Stage 0 (production database mismatch):** The Next Worker had `TURSO_DATABASE_URL` configured as a secret, causing `storage/index.ts` to select Turso (`createTursoD1`), whereas Cloudflare D1 `shiryo-studio` was a stale copy untouched since 2026-10-05 (missing `koui_claims` and recent projects). Binding `shiryo-studio-api` to D1 caused `/api/w` writes to fail with 500 for ~17 minutes until `fix/api-turso` (PR #79) removed the D1 binding, unified `repositoryFromEnv` in `storage/index.ts`, and made `getRepository()` fail closed if no database is configured.

### Rejected alternatives

1. **Upgrading to a paid Workers plan:** Excluded by project policy ($0 spending limit across hosted research tools so long-lived humanities infrastructure does not depend on recurring grant funds).
2. **Changing or caching the database (e.g., precomputing tallies in PR #77):** Reduces Turso row reads, not Worker CPU; database wait is network I/O, and static pages without database access still exceeded 10 ms under Next SSR.
3. **Keeping SSR on Hono (`renderToString` / Hono JSX):** HTML rendering on every page load is the CPU cost being eliminated, and invoking the Worker on every navigation consumes the daily free-tier request quota.
4. **Next.js static export (`output: 'export'`):** Retains RSC payload conventions and Next's client router without server routes, while dynamic `:id` routes cannot be pre-enumerated at build time.
5. **Gradual percentage rollout across versions:** With Next SSR and a Vite SPA live simultaneously, a user could hit both stacks within one session and fetch missing `/_next/*` or `/assets/*` chunks across versions.
6. **Deploying under a new Worker name and swapping custom domains:** Custom domain reassignment re-issues certificates and slows rollback, whereas deploying to the existing `shiryo-studio` Worker keeps secrets and domains attached and allows instant rollback via `wrangler rollback <version-id>`.

### Chosen architecture (Stage 1)

- Single Worker `shiryo-studio` (`workers/api/wrangler.studio.jsonc`):
  - Cloudflare Workers Static Assets serves `web/dist-spa` directly at the edge (`not_found_handling = "single-page-application"`, `html_handling = "auto-trailing-slash"`). Page navigations do **not** invoke the Worker.
  - `run_worker_first = ["/api/*", "/api-docs"]` routes all 59 API, authentication, UI view, and OpenAPI handlers to Hono (`workers/api/src/app.ts`).
- Binding user conditions preserved:
  1. All page, API (`/api/v1/*`, `/api/w/v1/*`, `/api/auth/*`, `/api-docs`), and asset URLs unchanged.
  2. Existing HMAC-signed session cookies (`auth/session-token.ts`) and OAuth state cookies accepted without logging anyone out.
  3. Single-command cutover and `wrangler rollback` support (no database schema change in Stage 1).
  4. Documentation pages (`/docs/usage`, `/en/docs/usage`) rendered to static HTML at build time (`web/scripts/build-static-docs.mjs`) so they remain readable without JavaScript.

## 2026-11-13 (night) — Coexistence design, pitfalls, staging, and production cutover

### Coexistence and verification guards

To build and test the SPA while Next.js remained green in the same tree:

- **Request context (`web/src/server/request-context.ts`):** Replaced direct `next/headers` and `getCloudflareContext()` calls in `auth/session.ts`, `storage/index.ts`, and `lib/readings.ts` with an `AsyncLocalStorage` context (`runWithRequestContext` in Hono; `server/next-context.ts` provider in Next).
- **Generated route table (`web/scripts/gen-routes.mjs`):** Moved 47 API handlers to `web/src/server/routes/`, added 11 `/api/ui/*` page-view endpoints and `POST /api/auth/logout` (59 handlers total), and ran the route test suite against both direct calls and Hono (`workers/api` project `routes-via-hono`).
- **Shared page bodies + bundler shims:** Split all 15 pages into `page.tsx` (Next data loader) and `body.tsx` (shared JSX), aliasing `@/i18n/routing`, `next/navigation`, and `next-intl` to `web/src/spa/shims/*` in `vite.config.ts` so client components needed zero import edits.

### Non-obvious pitfalls found during implementation

1. **SPA component reuse across `:id` navigations:** Next App Router remounts the page subtree when `[id]` changes, whereas React Router reuses the mounted component. Pressing `.` (next canvas) left `EditorClient`'s `useState(initialChars)` showing the previous canvas's annotations until the page wrapper in `src/spa/routes.tsx` was keyed on `location.pathname`.
2. **Locale detection scope in `next-intl`:** Recording 26 `curl` combinations against production showed that `next-intl` (`localePrefix: 'as-needed'`) redirects based on `NEXT_LOCALE` cookie and `Accept-Language` on **every** unprefixed path, not only `/`, and writes `NEXT_LOCALE` on explicit language switches; otherwise switching from `/en` back to Japanese bounced back to `/en`. Replicated in `src/spa/locale.ts` (32 replay tests).
3. **Origin check under Vite's dev proxy:** Writes (`PATCH`/`POST`) through `vite dev` / `vite preview` returned 403 cross-site errors because `wrangler dev` saw `Host: 127.0.0.1:8787` against browser `Origin: http://127.0.0.1:5173`; fixed with `xfwd: true` (`X-Forwarded-Host`).
4. **Transitive server imports in SPA bodies:** Tree-shaking hid a value import of `SOURCES_PER_PAGE` from `lib/views/project.ts` in `projects/[id]/body.tsx`. Caught by `src/spa/server-free.guard.test.ts` (TypeScript AST transitive import walk) and backed by `scripts/check-spa-build.mjs` (Vite sourcemap check); constants moved to `lib/project-limits.ts`.
5. **Transitive Next import in the Hono Worker (caught in Step F):** Non-transitive regex checks on `server/routes/**` missed `lib/metadata.ts` importing `./api` (the Next adapter that imports `server/next-context.ts`) instead of `./api-route`. Inspecting `workers/api/dist/index.js.map` revealed `next`, `react`, and `@opennextjs/cloudflare` inside the Worker bundle. Fixing `lib/metadata.ts` and adding `workers/api/scripts/check-worker-build.mjs` reduced the Worker bundle from **839.8 KiB (176.2 KiB gzip)** to **651.3 KiB (144.1 KiB gzip)** (217 modules, zero Next/React modules).
6. **Legacy host redirect without Worker invocations:** Because static assets bypass the Worker, Next middleware could no longer redirect `shiryo-studio.ldas.jp` to `anno-studio.ldas.jp` on page loads (leaving users on the old host without their session cookie). Added a Cloudflare zone Single Redirect rule (`anno-studio-legacy-host`, 308 preserving path and query) before cutover, plus a Hono fallback for `/api/*`.

### Staging and production measurements after cutover

- **Staging (`shiryo-studio-staging` on `workers.dev` + Turso copy `anno-studio-staging`, 3 rounds in `wrangler tail`):**
  - Static page loads (`/`): **0 Worker invocations**
  - API CPU time: `/api/v1/me` **2–3 ms**, `/api/ui/session` **2–4 ms**, `/api/ui/projects/:id` **5–6 ms**, `/api/ui/canvases/:id` **7–9 ms**, `/api/v1/canvases/:id/chars` **0 ms**, `/api/ui/projects/:id/export` **3–5 ms**, `/api/ui/projects/:id/koui-admin` **5–15 ms**.
- **Bundle budgets (gzip):**
  - SPA (`web/dist-spa`, 160 uploaded files, `.map` excluded via `.assetsignore`): first-load JS + CSS **121.4 kB** (budget 132 kB); all JS **397.7 kB** including lazy-loaded OpenSeadragon 84.9 kB and docs renderer 57.0 kB (budget 440 kB).
  - Worker (`shiryo-studio`): **839.8 KiB / 176.2 KiB gzip** at initial cutover (startup **11 ms**), **651.3 KiB / 144.1 KiB gzip** after removing the transitive `lib/metadata.ts` → `next-context` import (budget 750 KiB raw / 165 KiB gzip).
- **Production cutover (2026-11-13 ~23:24 local, version `6946dc9f`, rollback target `ba462f7e`):**
  - `GET /projects/f0bac1fe-bf0d-4795-bad8-7f6267b5eb51`: **10/10 HTTP 200** (was failing 8–10/10 with Error 1102 immediately prior).
  - `/`, `/en`, `/docs/usage`, `/en/docs/usage`, `/ja/projects/.../guidelines`, `/icon.svg`: all HTTP 200; `shiryo-studio.ldas.jp/projects?x=1` → HTTP 308.
  - `wrangler tail shiryo-studio` during live requests: **0 Worker invocations** on `/` and `/projects/...`; **0–1 ms CPU** on `/api/ui/session` (0 ms), `/api/v1/home` (1 ms), `/api/v1/me` (0 ms), all `outcome: ok`.
  - Logged-in browser session carried over from Next without re-authentication.

Claim candidate: Decoupling collaborative IIIF transcription/collation tools into edge-cached SPA assets plus a thin web-standard API Worker eliminates SSR cold-start CPU (5.9 MB handler, 50–251 ms CPU → 651 KiB API Worker, 0 Worker invocations on page loads and 0–9 ms CPU on standard views), keeping multi-editor humanities workflows within zero-cost serverless limits (see measurements before/after cutover above).

### Limitations / not yet measured

- Full-day p95 CPU across multi-editor peak review traffic (`koui-admin` reached 5–15 ms on staging over 126,478 rows; PR #77's precomputed tally table addresses read volume if needed).
- Static `/docs/<slug>` HTML pages do not perform server-side `Accept-Language` redirects when JavaScript is disabled (with JavaScript enabled, the SPA boot script applies locale detection).
- Unknown non-API paths return HTTP 200 with the client-rendered 404 view (`single-page-application` asset handling).
- Next.js, OpenNext, `next-intl`, and the separate `shiryo-studio-api` `/api/w/*` Worker remain in the repository as rollback scaffolding until Stage 1 has run cleanly for ~2 weeks (Step I).
