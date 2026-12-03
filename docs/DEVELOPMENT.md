# Running Shirushi locally

Locally, Shirushi runs as three processes:

| Process | Command | Address |
|---|---|---|
| Database | `turso dev` | http://127.0.0.1:8089 |
| API (Hono Worker) | `npx wrangler dev` in `workers/api` | http://localhost:8787 |
| Screens (Vite dev server) | `npm run spa:dev` in `web` | **http://localhost:5173** (open this one) |

The Vite dev server forwards `/api/*` and `/api-docs` to the API (`SPA_API`, default `http://localhost:8787`).
Nothing here touches a production database.

Requirements: Node.js 22, npm, the [`turso` CLI](https://docs.turso.tech/cli/introduction), and Python 3.10+ for the CLI and some checks.

## 1. Install

```sh
(cd web && npm ci)
(cd workers/api && npm ci)
```

## 2. Start a local database

```sh
mkdir -p web/.spa-dev
turso dev --db-file web/.spa-dev/dev.db --port 8089
```

In another terminal, create the tables:

```sh
cd web
TURSO_DATABASE_URL=http://127.0.0.1:8089 npm run db:turso
```

`web/.spa-dev/` is ignored by git. Run `npm run db:turso` again after pulling new migrations.

## 3. Start the API

Login needs a Google OAuth client. Create one as described in [DEPLOYMENT.md](DEPLOYMENT.md#2-google-oauth-client)
and add `http://localhost:5173` as an origin and `http://localhost:5173/api/auth/callback/google` as a redirect URI.

```sh
cd workers/api
npx wrangler dev --port 8787 --var TURSO_DATABASE_URL:http://127.0.0.1:8089 --var SHIRYO_GOOGLE_CLIENT_ID:<client-id>
```

Pass the client secret without putting it on the command line. `wrangler dev` reads secrets from
`workers/api/.dev.vars` (ignored by git):

```
SHIRYO_GOOGLE_CLIENT_SECRET=<client-secret>
```

If you prefer not to keep secrets in a file, pass them from a password manager instead, for example
`--var "SHIRYO_GOOGLE_CLIENT_SECRET:$(op read 'op://<vault>/<item>/<field>')"`.

`SHIRYO_SESSION_SECRET` is optional locally: without it, development uses a fixed, publicly known key.
Never run a public instance that way (production refuses to start without it).

Use `workers/api/wrangler.jsonc` (the default) for local development, not `wrangler.studio.jsonc`:
the latter expects a built `web/dist-spa` and carries the production routes.

## 4. Start the screens

```sh
cd web
npm run spa:dev
```

Open http://localhost:5173 and sign in with Google. The first time you open an image editor, the browser
downloads the detection models from Hugging Face; this takes a while.

Browser-side settings are read from `web/.env.local` in development (`web/.env.production` is used only by
`npm run spa:build`). For example, to use a local image proxy:

```
NEXT_PUBLIC_IMAGE_PROXY_BASE=http://localhost:8788
```

## Optional: the image proxy

Only needed for image servers that do not send CORS headers (see [DEPLOYMENT.md](DEPLOYMENT.md#7-images-and-cors-the-image-proxy-is-optional)).
It runs without a Cloudflare account:

```sh
cd workers/img-proxy
npm ci
npx wrangler dev --port 8788 --local
```

## Optional: working with a copy of real data

`web/scripts/spa-dev-local.zsh <dump.sql.gz>` restores a dump (made with `web/scripts/turso-dump.mjs`) into a
local database, applies new migrations, starts the API with a random session secret, and writes a signed
session cookie for the first project owner to `web/.spa-dev/cookie`. This lets you test without Google login.
Read the comments at the top of the script for the remaining steps. Treat dumps as personal data.

## Inference worker

Inference runs in a Web Worker. `web/scripts/build-worker.mjs` bundles it with esbuild into
`public/workers/segment.worker.js`; `spa:dev` and `spa:build` run it automatically. When you edit the worker
itself, run `npm run worker:watch` in `web` in another terminal. onnxruntime-web is loaded from a CDN at run time,
so it is not part of this bundle.

## Checks

```sh
./scripts/check.zsh           # web typecheck, tests, lint; CLI tests; migration numbering
./scripts/check.zsh --build   # also a production build
(cd workers/api && npm test)
```

CI (`.github/workflows/ci.yml`) runs the same checks on every pull request.

## The CLI

```sh
cd cli
pip install -e .
export SHIRYO_STUDIO_URL=http://localhost:5173
export SHIRYO_API_KEY=<key issued on the "API keys" screen>
shiryo-studio projects
```

See [GUIDE.md](GUIDE.md#command-line-interface) for the commands.

## Repository layout

```
web/src/app/        screens (pages are shared by the Vite app through aliases)
web/src/server/     API route handlers, used by workers/api
web/src/storage/    database access (Turso / D1)
web/src/domain/     rules that do not depend on storage (roles, vocabulary, ...)
web/src/inference/  in-browser detection and recognition
web/migrations/     database schema, numbered and applied in order
workers/api/        the Worker entry point (Hono)
cli/                Python CLI
```

The repository still contains the older Next.js build (`npm run dev` in `web`, port 3001). It is no longer
deployed; use the Vite setup above.

When several people or agents work at the same time, see [PARALLEL_WORK.md](PARALLEL_WORK.md) (Japanese) for
which files are shared and how to split work.
