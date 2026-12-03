# anno → Studio migration runbook (M1 → M5, rollback)

Companion to [anno-merge.md](anno-merge.md) §3. Commands are single lines for zsh; run them from
`web/` of the checkout that has this branch merged. All user data (dumps, manifest cache, plans,
ledgers, reports) stays outside git under `~/git/shiryo/shiryo-studio-backups/anno-m1/`.

Tool: `node scripts/anno-import.mjs <command>` (source: `web/src/migrate/anno/`). Commands:
`prefetch`, `plan`, `apply [--dry-run]`, `verify`, `rollback [--dry-run]`, `fixture`.

Targets:
- `--target local`: the local D1 of `wrangler.jsonc` (rehearsal).
- `--target turso`: `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` from the environment. Pass them inline
  from `turso` or `op read`, never write them to a file. Writes also need `--confirm-db <name>`, which
  must match the database in the URL (`anno-studio-staging` or `anno-studio`).

## 0. Preconditions

1. Merged on main: notes (0032), personal projects (0033, `projects.personal_of`), the `note` field level,
   and the kojima compat API. Without 0033 the importer warns: `/open` would then create a second
   personal project.
2. Migrations applied to the target: `zsh scripts/turso-prod.zsh migrate` (production). Staging is
   recreated from production in step 3.
3. `npm ci` in `web/`.

## 1. M1 snapshot (Firestore, ~19k reads; check the free-tier quota first)

Directory for this snapshot (use the real date):

    D=~/git/shiryo/shiryo-studio-backups/anno-m1/2026-11-16; B=~/git/shiryo/shiryo-studio-backups/anno-m1

    cd .. && NODE_PATH=~/git/nakamura196/iiif-annotator/node_modules FIREBASE_SERVICE_ACCOUNT_BASE64="$(op read 'op://Personal/mirador-1809b firebase service account/credential')" OUT_DIR=$D node scripts/anno-migrate/m1-snapshot.cjs --collections annotationPages,api_keys,metadata_vocabularies,system --auth && cd web

The frozen `annotations` collection (14,338 reads) can go on another day:

    cd .. && NODE_PATH=~/git/nakamura196/iiif-annotator/node_modules FIREBASE_SERVICE_ACCOUNT_BASE64="$(op read 'op://Personal/mirador-1809b firebase service account/credential')" OUT_DIR=$D node scripts/anno-migrate/m1-snapshot.cjs --collections annotations && cd web

## 2. M2 prefetch and plan

Prefetch the ~462 manifests, their info.json, and the first bytes of each annotated canvas's image.
It is resumable: rerun it after any interruption, and only missing items are fetched.

    node scripts/anno-import.mjs prefetch --dump $D --cache $B/manifests

Before the dump exists, a list file (one URL per line) works as well:
`node scripts/anno-import.mjs prefetch --list <file> --cache $B/manifests --probe first`.

Plan against staging (read-only; needs a fresh staging copy, step 3.1):

    mkdir -p $B/plans && TURSO_DATABASE_URL=$(turso db show anno-studio-staging --url) TURSO_AUTH_TOKEN=$(turso db tokens create anno-studio-staging --expiration 1d) node scripts/anno-import.mjs plan --dump $D --cache $B/manifests --target turso --out $B/plans/staging-full.json --batch anno-staging-full

Read the summary and `$B/plans/staging-full.report.json`:
- `skippedUsers`: uids without an Auth record (test data in M0). Add `--include-no-auth` to import them,
  or `--exclude-uids a,b` to drop more.
- `oldOnly`: old `annotations` items that have no match in annotationPages. They are included by
  default; use `--old-only skip` to leave them out.
- `deadManifests`, `canvasesNotInManifest`: canvases kept without an image.
- Canvases are matched by (source, IIIF canvas id). A canvas already in the user's source (opened
  in Studio before the import) is reused; anything else gets its own id per source, so two anno users
  on one manifest do not collide.
- `flagged`: curved and multi-path SVGs (simplified to points).

## 3. M3 rehearsal on staging

3.1 Fresh copy of production:

    zsh scripts/staging.zsh refresh

3.2 Dry run. It prints planned/existing/insert per table and the rows-written estimate
(1 + indexes per inserted row; local D1 measured exactly this for inserts):

    TURSO_DATABASE_URL=$(turso db show anno-studio-staging --url) TURSO_AUTH_TOKEN=$(turso db tokens create anno-studio-staging --expiration 1d) node scripts/anno-import.mjs apply --plan $B/plans/staging-full.json --target turso --dry-run

3.3 Apply (writes `$B/plans/staging-full.ledger.jsonl`). If it is interrupted, rerun the same command;
existing rows are skipped:

    TURSO_DATABASE_URL=$(turso db show anno-studio-staging --url) TURSO_AUTH_TOKEN=$(turso db tokens create anno-studio-staging --expiration 1d) node scripts/anno-import.mjs apply --plan $B/plans/staging-full.json --target turso --confirm-db anno-studio-staging

3.4 Verify: counts per user and per manifest, plus a coordinate round-trip on 200 sampled items:

    TURSO_DATABASE_URL=$(turso db show anno-studio-staging --url) TURSO_AUTH_TOKEN=$(turso db tokens create anno-studio-staging --expiration 1d) node scripts/anno-import.mjs verify --plan $B/plans/staging-full.json --dump $D --cache $B/manifests --target turso

3.5 By hand: open 10 sampled canvases side by side with anno, run the exports and the kojima compat API
against staging, and log in as a migrated user.

3.6 Rehearse the rollback too, then re-apply (step 3.3):

    TURSO_DATABASE_URL=$(turso db show anno-studio-staging --url) TURSO_AUTH_TOKEN=$(turso db tokens create anno-studio-staging --expiration 1d) node scripts/anno-import.mjs rollback --batch anno-staging-full --ledger $B/plans/staging-full.ledger.jsonl --target turso --confirm-db anno-studio-staging

## 4. M5 cutover (production)

Production credentials come from 1Password item `Turso anno-studio read-write - Cloudflare Worker`
(plan §3). Below, `<url-field>` and `<token-field>` are placeholders for its field names; check the
labels in the 1Password app (do not print the values). A 1-day token from the `turso` CLI, as
`scripts/turso-prod.zsh` does, works as well.

Option A (simple): one full import during the maintenance window.

1. anno: `MAINTENANCE_MODE` on (writes 503, reads continue).
2. Fresh snapshot (step 1) into a new `$D`, then `prefetch` (step 2; the cache makes it quick).
3. Plan against production:

       TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs plan --dump $D --cache $B/manifests --target turso --out $B/plans/prod-full.json --batch anno-prod-full

4. Dry run, then apply:

       TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs apply --plan $B/plans/prod-full.json --target turso --dry-run

       TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs apply --plan $B/plans/prod-full.json --target turso --confirm-db anno-studio

5. Verify (same as 3.4 with the production credentials and `prod-full.json`). It must print `OK`.
6. Switch kojima's base URL to Studio.

Option B (shorter window): full import before the window, delta inside it.

1. Before the window: steps A.3–A.5 with an earlier snapshot `$D1` (batch `anno-prod-full`).
   Note the snapshot's start time `T` (`runs[0].startedAt` in `$D1/manifest.json`).
2. In the window: maintenance on, new snapshot `$D2`, then `prefetch --dump $D2`.
3. Delta plan. Only canvases whose shards changed after `T` are in scope, plus shards deleted in anno:

       TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs plan --dump $D2 --cache $B/manifests --target turso --out $B/plans/prod-delta.json --batch anno-prod-delta --since T

4. Apply as in A.4 with `prod-delta.json`. Notes changed in anno are updated, and notes deleted in anno
   are deleted. A note edited in Studio after `T` is left alone and counted under `conflicts`.
5. Verify with a fresh full plan of `$D2` (it is a no-op plan; its expectations reflect `$D2`):
   run `plan` with `--out $B/plans/prod-check.json --batch check`, then `verify --plan $B/plans/prod-check.json --dump $D2`.
6. Switch kojima's base URL.

## 5. Rollback (before M6 only)

Undo one batch exactly. Inserted rows are deleted; notes that a delta updated or deleted are restored
from the ledger's before-images. Roll back the newest batch first (delta, then full). Users created by
the batch are removed only if nothing else refers to them.

    TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs rollback --batch anno-prod-delta --ledger $B/plans/prod-delta.ledger.jsonl --target turso --confirm-db anno-studio

    TURSO_DATABASE_URL="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<url-field>')" TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio read-write - Cloudflare Worker/<token-field>')" node scripts/anno-import.mjs rollback --batch anno-prod-full --ledger $B/plans/prod-full.ledger.jsonl --target turso --confirm-db anno-studio

Add `--dry-run` to see what a rollback would touch. If the ledger is lost, `rollback` without
`--ledger` still deletes notes by `import_batch` and sources (with their canvases) by
`imported_from = anno-import:<batch>`. Projects, users and API keys then stay, and are removed by hand.
Then turn anno's maintenance mode off.

## Local rehearsal with the synthetic fixture

    npx wrangler d1 migrations apply shiryo-studio --local

    F=/tmp/anno-fixture; node scripts/anno-import.mjs fixture --out $F/dump && node scripts/anno-import.mjs prefetch --dump $F/dump --cache $F/cache --fixture --pause-ms 0 && node scripts/anno-import.mjs plan --dump $F/dump --cache $F/cache --target local --out $F/plan.json --batch r1 && node scripts/anno-import.mjs apply --plan $F/plan.json --target local && node scripts/anno-import.mjs verify --plan $F/plan.json --dump $F/dump --cache $F/cache --target local

## Rules the transform follows

- Users: `google_sub = firebase:<uid>` if new. An existing Studio user is reused when it has that
  sub or the same lower-cased email.
- One private personal project per user (`personal_of`). One source per manifest, with `source_url`
  set to anno's manifestId verbatim. Canvases only for annotated canvases, with `iiif_canvas_id` set to
  anno's canvasId verbatim.
- Canvas `width/height` is the size the image server actually returns for `full/full`, read from the
  image header. It is not the info.json size: clioimg serves 5000 px for a 6592 px image. Note geometry
  = canvas coordinates × served size / canvas size.
- Notes: `source_ref` is anno's item id, `provenance = imported`, `import_batch` is set, the original
  `created/modified` times are kept, and `body_format` is html when the body has tags. Curves keep
  on-curve points only, and multi-path SVGs keep their largest ring (both are flagged).
- Old `annotations`: dropped when annotationPages has the same id, the same content, or the same box
  (edited later). The rest are included by default and reported.
- API keys: anno's SHA-256 hashes are copied (same hash scheme). Expired keys are skipped. A hash
  owned by another Studio user is refused.
- Vocabulary labels become `note`-level text fields of the owner's personal project, de-duplicated.
