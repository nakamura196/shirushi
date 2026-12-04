/**
 * Recompute a koui project's progress counts (canvases.n_checked / n_changed, koui_tally, koui_level)
 * with the app's own statements (storage/d1/kouiTally.ts projectTallyStatements).
 *
 * The app recomputes only the canvas being edited. Run this after a bulk change to the data that the
 * counts depend on, e.g. after filling chars.shown_text (migration 0040) from a machine pass's log.
 * Run it after the code with the current "changed" rule is deployed, so later saves use the same rule.
 *
 * Usage (from web/):
 *   npx esbuild scripts/koui-retally.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.cache/koui-retally.mjs
 *   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... node node_modules/.cache/koui-retally.mjs <project-id>
 * (bundled inside web/ so that node finds @libsql/client in node_modules)
 * The token should be a short-lived one (`turso db tokens create <db> --expiration 1d`), kept out of files.
 */
import { projectTallyStatements } from '../src/storage/d1/kouiTally';
import { tursoClient } from '../src/storage/turso/client';
import { createTursoD1 } from '../src/storage/turso/d1-compat';

const projectId = process.argv[2];
if (!projectId) {
  console.error('usage: node r.mjs <project-id>');
  process.exit(1);
}

const db = createTursoD1(tursoClient());
const sums = () =>
  db
    .prepare('SELECT SUM(n_checked) AS checked, SUM(n_changed) AS changed FROM canvases WHERE project_id = ?')
    .bind(projectId)
    .first<{ checked: number | null; changed: number | null }>();

console.log('before', await sums());
await db.batch(projectTallyStatements(db, projectId));
console.log('after ', await sums());
