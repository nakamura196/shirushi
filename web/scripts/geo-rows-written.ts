/**
 * Measure D1 rows written by the place-point review (workflow 'geo', docs/design/geo-review.md, step 5).
 *
 * Runs the real storage code (storage/d1/geo.ts) against a fresh local D1 (miniflare via getPlatformProxy)
 * and sums meta.rows_written per operation. Rows written count index entries too, so this is the number
 * that counts against the D1 / Turso write quota. Nothing remote is touched.
 *
 * Usage (from web/):
 *   DIR=$(mktemp -d)
 *   npx wrangler d1 migrations apply shiryo-studio --local --persist-to "$DIR"
 *   npx esbuild scripts/geo-rows-written.ts --bundle --platform=node --format=esm --packages=external --outfile="$DIR/m.mjs"
 *   node "$DIR/m.mjs" "$DIR" <studio_geo.jsonl>
 *
 * The JSONL is the import file from kamakura-ibun-geo (unpublished data: pass its path, do not copy it here).
 */
import { readFileSync } from 'node:fs';

import { getPlatformProxy } from 'wrangler';

import { parseGeoImportRow } from '../src/domain/geo';
import { createGeoRepo } from '../src/storage/d1/geo';

const [persistDir, jsonlPath] = process.argv.slice(2);
if (!persistDir || !jsonlPath) {
  console.error('usage: node m.mjs <persist-dir> <studio_geo.jsonl>');
  process.exit(2);
}

let written = 0;

/** Wrap the binding so every statement reports rows_written; first() goes through all() to get meta. */
function counting(db: any): any {
  const RAW = Symbol('raw');
  const wrapStmt = (s: any): any => ({
    [RAW]: s,
    bind: (...a: unknown[]) => wrapStmt(s.bind(...a)),
    run: async () => {
      const r = await s.run();
      written += r.meta?.rows_written ?? 0;
      return r;
    },
    all: async () => {
      const r = await s.all();
      written += r.meta?.rows_written ?? 0;
      return r;
    },
    first: async (col?: string) => {
      const r = await s.all();
      written += r.meta?.rows_written ?? 0;
      const row = (r.results as any[])[0] ?? null;
      return row && col ? row[col] : row;
    },
  });
  return {
    prepare: (q: string) => wrapStmt(db.prepare(q)),
    batch: async (stmts: any[]) => {
      const rs = await db.batch(stmts.map((x) => x[RAW]));
      for (const r of rs) written += r.meta?.rows_written ?? 0;
      return rs;
    },
  };
}

async function measure<T>(label: string, f: () => Promise<T>, times = 1): Promise<T> {
  const before = written;
  let out!: T;
  for (let i = 0; i < times; i++) out = await f();
  const n = written - before;
  console.log(`${label.padEnd(44)} ${String(n).padStart(7)} rows${times > 1 ? `  (${(n / times).toFixed(1)} each, n=${times})` : ''}`);
  return out;
}

const proxy = await getPlatformProxy<{ DB: any }>({ persist: { path: persistDir } });
try {
  const raw = proxy.env.DB;
  const db = counting(raw);
  const t = new Date().toISOString();
  await raw.batch([
    raw.prepare(`INSERT INTO users (id, google_sub, email, name, created_at, last_seen_at) VALUES ('u1','s1','a@example.invalid','A',?1,?1)`).bind(t),
    raw.prepare(`INSERT INTO users (id, google_sub, email, name, created_at, last_seen_at) VALUES ('u2','s2','b@example.invalid','B',?1,?1)`).bind(t),
    raw.prepare(`INSERT INTO projects (id, title, owner_id, created_at, updated_at, workflow) VALUES ('p1','geo','u1',?1,?1,'geo')`).bind(t),
  ]);

  const rows = readFileSync(jsonlPath, 'utf8').split('\n').filter((l) => l.trim()).map((l) => parseGeoImportRow(JSON.parse(l)));
  const repo = createGeoRepo(db);
  console.log(`items: ${rows.length}`);

  await measure('import, first time', () => repo.importGeoItems('p1', rows));
  await measure('import again, nothing reviewed', () => repo.importGeoItems('p1', rows));

  // One review as the screen does it: "Continue" claims the next item, the item screen re-claims it,
  // the save writes the item, leaving releases the claim.
  const N = 20;
  const ids: string[] = [];
  await measure('continue (pick + claim)', async () => {
    const id = await repo.startNextGeoItem('p1', 'u2', null);
    if (!id) throw new Error('nothing left');
    ids.push(id);
    await repo.releaseGeoItem(id, 'u2'); // so the next call picks a new item; counted below separately
  }, N);
  await measure('open item (re-claim own)', async () => {
    for (const id of ids) await repo.claimGeoItem(id, 'p1', 'u2');
  });
  await measure('save (accept / fix)', async () => {
    for (const id of ids) {
      const it = (await repo.findGeoItem(id))!;
      const r = await repo.saveGeoItem(id, it.revision, { lat: 35, lon: 135, source: 'manual', site: null, note: null, provenance: 'fixed' }, 'u2');
      if (!r.ok) throw new Error('stale');
    }
  });
  await measure('stale save (refused)', async () => {
    const r = await repo.saveGeoItem(ids[0], 0, { lat: 35, lon: 135, source: 'manual', site: null, note: null, provenance: 'fixed' }, 'u2');
    if (r.ok) throw new Error('expected refusal');
  });
  await measure('leave (release claim)', async () => {
    for (const id of ids) await repo.releaseGeoItem(id, 'u2');
  });
  await measure(`import again, ${N} reviewed kept`, () => repo.importGeoItems('p1', rows));
  await measure('progress page (read only)', () => repo.geoProgressRows('p1'));
  await measure('list items (read only)', () => repo.listGeoItems('p1', {}));
} finally {
  await proxy.dispose();
}
