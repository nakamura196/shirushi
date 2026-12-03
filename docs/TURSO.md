# Production database (Turso)

Production runs on Cloudflare Workers (the `shiryo-studio` Worker, `workers/api/wrangler.studio.jsonc`).
Its data lives in Turso, database `anno-studio`. The Cloudflare D1 database `shiryo-studio` is no longer
written (since 2026-10) and is kept only as an old copy.

There is no Vercel deployment. The Vercel project that used to mirror this app was disconnected on 2026-11-15.

## How the app picks the database

- If `TURSO_DATABASE_URL` is set, the app uses Turso; otherwise it uses the D1 binding (local development).
- `web/src/storage/turso/d1-compat.ts` gives Turso the same call shape as D1, so the SQL in
  `web/src/storage/d1/*` runs unchanged on both.
- In production, `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are Worker secrets.

## Applying migrations to production

Migrations are not applied by the Deploy workflow. Apply them **before** merging a PR that needs them,
so new code never runs against old tables.

```
zsh web/scripts/turso-migrate-prod.zsh
```

It creates a one-day token on the spot and runs `scripts/turso-migrate.mjs`, which records applied files
in the `_migrations` table, so running it twice is safe. `web/scripts/turso-prod.zsh` wraps the same
step together with one-off backfills.

## Reading production data

`turso db shell anno-studio "<SELECT ...>"` works for read-only checks (requires `turso auth login`).
Backups and restore: [BACKUP.md](BACKUP.md).
