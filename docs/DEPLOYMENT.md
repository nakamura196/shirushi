# Deploying your own instance

This guide sets up Shirushi on your own Cloudflare account. It describes the current production layout:
one Cloudflare Worker that serves the screens and the API, with the data in Turso.

What you need:

- a Cloudflare account (the free plan is enough for a small instance)
- a [Turso](https://turso.tech) account and the `turso` CLI
- a Google Cloud project, for the OAuth client used for login
- Node.js 22 and npm, and `wrangler` (installed by `npm ci`)
- optional: a domain on Cloudflare, a Firebase project (e-mail sign-in links)

All commands are run from the repository root unless a `cd` is shown.

## Overview

| Part | Where it lives | Configured by |
|---|---|---|
| Screens (Vite + React) | built into `web/dist-spa`, served as static files | build-time variables (`web/.env.production`) |
| API (Hono) | Worker `shiryo-studio`, `workers/api` | `workers/api/wrangler.studio.jsonc` (`vars`) and Worker secrets |
| Database | Turso | `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` secrets |
| Image proxy (optional) | Worker `shiryo-studio-img-proxy`, `workers/img-proxy` | `workers/img-proxy/wrangler.jsonc` |

Requests to `/api/*` and `/api-docs` run the Worker. Everything else is a static file;
unknown paths return `index.html` and the single-page app draws the screen.

## 1. Database (Turso)

```sh
turso db create <db-name>
turso db show <db-name> --url             # libsql://... → TURSO_DATABASE_URL
turso db tokens create <db-name>          # read-write token for the app → TURSO_AUTH_TOKEN
```

Apply the schema. `web/scripts/turso-migrate.mjs` runs `web/migrations/*.sql` in order and records what it
applied in a `_migrations` table, so running it again only applies new files.

```sh
cd web
npm ci
TURSO_DATABASE_URL='libsql://<db-name>-<org>.turso.io' TURSO_AUTH_TOKEN='<token>' npm run db:turso
```

To avoid typing the token into your shell history, keep it in a password manager and inject it
(for example `op run --env-file=.env.local -- npm run db:turso` with 1Password).

Run the migrations again after every update that adds files to `web/migrations/`.
Deploying does not apply migrations.

## 2. Google OAuth client

In the Google Cloud console, open "APIs & Services" → "Credentials" → "Create credentials" →
"OAuth client ID", and choose **Web application**.

| Field | Value |
|---|---|
| Authorized JavaScript origins | `https://<your-domain>` and, for local development, `http://localhost:5173` |
| Authorized redirect URIs | `https://<your-domain>/api/auth/callback/google` and `http://localhost:5173/api/auth/callback/google` |

The redirect URI is the page's origin plus `/api/auth/callback/google`. It must match **exactly**,
including the scheme, `www` and the port. `redirect_uri_mismatch` from Google means it does not.

The client ID is public and goes into `vars`. The client secret is a secret (step 4).

### Optional: e-mail sign-in links

People without a Google account can sign in with a link sent by e-mail. This uses the "Email link" sign-in of
Firebase Authentication, called from the server (`web/src/auth/firebase.ts`).

1. Create a Firebase project and enable Authentication → Sign-in method → Email/Password → Email link.
2. Add your domain to Authentication → Settings → Authorized domains (`localhost` is there by default).
3. Put the project's Web API key into the secret `SHIRYO_FIREBASE_API_KEY` (step 4).

If `SHIRYO_FIREBASE_API_KEY` is not set, the e-mail option does not appear. The same e-mail address signs in
as the same user whether they use Google or the link. Firebase's free plan limits how many sign-in e-mails
can be sent per day; when the limit is reached, users are asked to sign in with Google.

## 3. Worker configuration

Edit `workers/api/wrangler.studio.jsonc`. This file holds the values for the maintainer's instance;
replace them with yours.

| Key | What to set |
|---|---|
| `name` | Worker name. Keep `shiryo-studio` or choose your own. |
| `routes` | Your custom domain(s), e.g. `{ "pattern": "annotate.example.org", "custom_domain": true }`. Remove the `ldas.jp` entries. Leave the list empty to use the `*.workers.dev` address only. |
| `vars.SHIRYO_TITLE` | Site title used by the server. |
| `vars.SHIRYO_SITE_URL` | Public URL of your instance, e.g. `https://annotate.example.org`. |
| `vars.SHIRYO_LEGACY_HOSTS` | Set to `""`. (Old host names that the API redirects to the current one.) |
| `vars.SHIRYO_GOOGLE_CLIENT_ID` | The OAuth client ID from step 2. |
| `vars.SHIRYO_ALLOWED_EMAIL_DOMAINS` | Comma-separated e-mail domains allowed to sign in, e.g. `example.ac.jp`. Empty means anyone with a Google account can sign in. |

Do **not** use `workers/api/wrangler.jsonc` for deployment. It belongs to a retired Worker, and
`npm run deploy` in `workers/api` uses it.

## 4. Secrets

Secrets are stored on the Worker, not in files. Pass each value on standard input:

```sh
cd workers/api
npm ci
npx wrangler secret put SHIRYO_SESSION_SECRET --config wrangler.studio.jsonc        # random string, 32+ characters
npx wrangler secret put SHIRYO_GOOGLE_CLIENT_SECRET --config wrangler.studio.jsonc
npx wrangler secret put TURSO_DATABASE_URL --config wrangler.studio.jsonc
npx wrangler secret put TURSO_AUTH_TOKEN --config wrangler.studio.jsonc
npx wrangler secret put SHIRYO_FIREBASE_API_KEY --config wrangler.studio.jsonc      # optional
```

`openssl rand -hex 32` makes a good session secret. Without `SHIRYO_SESSION_SECRET` the Worker refuses to
start in production (in development it falls back to a known key).

From a password manager, without writing the value anywhere:

```sh
op read 'op://<vault>/<item>/<field>' | npx wrangler secret put SHIRYO_GOOGLE_CLIENT_SECRET --config wrangler.studio.jsonc
```

## 5. Build-time settings for the screens

Values used by the browser are **baked into the build**; Worker `vars` do not reach them.
Edit `web/.env.production` (it is committed on purpose: it holds configuration, not secrets).

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_IMAGE_PROXY_BASE` | empty (no proxy) | Base URL of the image proxy (section 7). The file in this repository points to the maintainer's proxy: **remove or replace it.** |
| `NEXT_PUBLIC_MODEL_URL_TEMPLATE` | `https://huggingface.co/nakamura196/{repo}/resolve/main/{file}` | Where model files are downloaded from. `{repo}` and `{file}` are replaced. |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | `ja` | Default UI language, `ja` or `en`. |
| `NEXT_PUBLIC_BASE_PATH` | empty | Set only when the app is served under a sub-path. |
| `SHIRYO_SITE_NAME_JA` / `SHIRYO_SITE_NAME_EN` | `Shirushi` | Name shown in the UI. |
| `SHIRYO_SITE_DESC_JA` / `SHIRYO_SITE_DESC_EN` | built-in text | Description shown in the UI and page metadata. |

## 6. Build and deploy

```sh
(cd web && npm ci && npm run spa:build)                                   # → web/dist-spa
(cd workers/api && npx wrangler deploy --config wrangler.studio.jsonc)
```

Open the address that `wrangler deploy` prints (your domain, or `https://<name>.<account>.workers.dev`)
and sign in with Google.

To go back to an earlier version: `npx wrangler rollback <version-id> --name <worker-name>`
(list versions with `npx wrangler deployments list --name <worker-name>`).

### Automatic deployment from GitHub

`.github/workflows/deploy.yml` builds and deploys after CI passes on `main`. It needs:

- repository secrets `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers", limited to your account
  and zone) and `CLOUDFLARE_ACCOUNT_ID`, in an environment named `production`
- edits to the smoke checks at the end of the workflow, which request `shirushi.ldas.jp` and read the routes
  of the `ldas.jp` zone. Replace them with your domain and zone.

If the two secrets are not set, the workflow skips deployment, so a fork does not fail.

## 7. Images and CORS (the image proxy is optional)

Shirushi reads image pixels in the browser to make thumbnails and to run detection. A browser only allows this
when the image server answers with an `Access-Control-Allow-Origin` header (CORS). Without it,
**images from that server cannot be registered or analysed.**

The app always tries the image server directly first. Only when that fails, and a proxy is configured,
it fetches the image through the proxy. So: **start without a proxy.** Add one only if you use
image servers that do not send CORS headers.

Results of a check on 2026-12-03 (request with an `Origin` header, value of `Access-Control-Allow-Origin`):

| Image server | CORS | Proxy needed |
|---|---|---|
| Historiographical Institute, The University of Tokyo (`clioimg.hi.u-tokyo.ac.jp`, `cantaloupe.lab.hi.u-tokyo.ac.jp`) | `*` | no |
| National Institute of Japanese Literature (`kokusho.nijl.ac.jp`) | `*` | no |
| National Diet Library Digital Collections (`dl.ndl.go.jp`) | `*` | no |
| Kanazawa Bunko database (`kanazawabunko-db.pen-kanagawa.ed.jp`) | none | **yes** |

Servers change their settings; check yours the same way:

```sh
curl -sI -H 'Origin: https://example.org' '<image-url>' | grep -i access-control-allow-origin
```

No output means the server does not allow it, and you need the proxy for that server.

### Setting up the proxy

`workers/img-proxy` is a small Worker. It is **not an open proxy**: it only fetches from hosts in
`ALLOWED_HOSTS`, refuses private network addresses, and only passes image content types.

```sh
cd workers/img-proxy
cp wrangler.jsonc.example wrangler.jsonc     # then edit name, ALLOWED_HOSTS, ALLOWED_ORIGINS
npm ci
npx wrangler deploy
```

- `ALLOWED_HOSTS`: comma-separated host names, wildcards allowed (`*.example.ac.jp`). List only the servers that need it.
- `ALLOWED_ORIGINS`: origins of your Shirushi instance that may use the proxy, or `*`.

Put the proxy's URL into `NEXT_PUBLIC_IMAGE_PROXY_BASE` in `web/.env.production`, then build and deploy again (step 6).

## 8. Administration

### Administrators

An administrator can **view** every project, including ones they are not a member of. They cannot edit, delete
or change members in projects where they have no role. A user must have signed in once before they can be made
an administrator.

There is no screen for this. Set it in the database (e-mail addresses are stored in lower case):

```sh
turso db shell <db-name> "UPDATE users SET is_admin = 1 WHERE email = 'someone@example.org'"
turso db shell <db-name> "SELECT email FROM users WHERE is_admin = 1"
```

`scripts/setup/set-admin.zsh` and `scripts/setup/deploy.zsh` belong to the older Next.js + D1 setup and do not
apply to the layout described here.

### Backups

The database is the only copy of the proofreading work: images can be fetched again, corrections cannot.
Take regular dumps:

```sh
cd web
TURSO_DATABASE_URL='libsql://...' TURSO_AUTH_TOKEN='<read-only token>' node scripts/turso-dump.mjs > shirushi-$(date -u +%Y%m%dT%H%M%SZ).sql
```

- Use a **read-only** token for backups: `turso db tokens create <db-name> --read-only`.
- The dump is plain SQL in the same order as `sqlite3 .dump`. Check it with `sqlite3 check.db < dump.sql`.
- **Do not store dumps in a public place.** They contain project titles, image URLs and user names and e-mail addresses.
- To restore, load the dump into a new database first (`turso db create`, then `turso db shell <new-db> < dump.sql`)
  and only then switch the app to it.

[BACKUP.md](BACKUP.md) (Japanese) describes the maintainer's backup layers. The scheduled backup workflow it mentions
is kept in the maintainer's private repository and is not part of this one.

### Updating

1. Pull the new version.
2. Apply new migrations (step 1, `npm run db:turso`). Take a backup first.
3. Build and deploy (step 6).

## Other configuration files

- `web/wrangler.jsonc` and `web/wrangler.jsonc.example`: the older Next.js (OpenNext) + D1 deployment. Not used by the layout above.
- `workers/api/wrangler.staging.jsonc`: the maintainer's staging Worker. Copy it if you want a staging instance with its own Turso database.
