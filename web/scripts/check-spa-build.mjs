#!/usr/bin/env node
/**
 * Checks the SPA build in dist-spa/ (run by `npm run spa:build` after `vite build`, or alone: `npm run spa:check`).
 *
 * 1. No server code in the bundle. Reads the source maps, i.e. the modules Vite actually bundled (after tree
 *    shaking), and fails on any file under src/{auth,server,storage,lib/views} (storage/types.ts is allowed) or
 *    any of Next, next-intl, OpenNext, libsql, Hono. src/spa/server-free.guard.test.ts checks the same before
 *    building; this is the ground truth.
 * 2. No server secret or binding name in the JS.
 * 3. Size budget. The first load (entry JS + the chunks index.html preloads + CSS) and the whole JS, gzip.
 *    The budgets are the 2026-11-13 sizes plus about 10%: raise them on purpose, in this file, when a change
 *    is worth it.
 *
 * Prints a short size table either way. Exit code 1 if a check fails.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

/** SPA_DIST overrides the folder (used to test this script on a doctored copy). */
const DIST = process.env.SPA_DIST ?? new URL('../dist-spa/', import.meta.url).pathname;

const BUDGET_KB = {
  /** Entry JS + preloaded chunks + CSS, gzip. 2026-11-13: 119.9 kB. */
  firstLoad: 132,
  /**
   * All JS in dist-spa, gzip (OpenSeadragon, page chunks, the OCR worker). 2026-11-13: 340.7 kB.
   * Step E added the docs page (57 kB: react-markdown + remark-gfm + the docs text; Next rendered it on the server).
   * Loaded only on /docs/*, and the static docs HTML is readable without it. 2026-11-13: 397.7 kB.
   * 2026-11-19: +284.7 kB for MapLibre (the place-point review map, chunk GeoMap-*.js). Loaded only on /geo-items/*;
   * the first load did not change (123.6 kB). 724.8 kB.
   */
  allJs: 750,
};

const FORBIDDEN_MODULE = [
  /(^|\/)src\/(auth|server|lib\/views)\//,
  /(^|\/)src\/storage\/(?!types\.ts$)/,
  /node_modules\/(next|next-intl|@opennextjs\/[^/]+|@libsql\/[^/]+|libsql|hono|server-only)\//,
];
const FORBIDDEN_TEXT = ['SHIRYO_SESSION_SECRET', 'TURSO_AUTH_TOKEN', 'TURSO_DATABASE_URL', 'GOOGLE_CLIENT_SECRET', 'getCloudflareContext'];

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(DIST);
const js = files.filter((f) => f.endsWith('.js'));
const gz = (f) => gzipSync(readFileSync(f)).length;
const kb = (n) => Math.round(n / 102.4) / 10;
const errors = [];

// 1. Bundled modules, from the source maps.
for (const map of files.filter((f) => f.endsWith('.js.map'))) {
  const { sources } = JSON.parse(readFileSync(map, 'utf8'));
  for (const s of sources) {
    const path = s.replace(/^(\.\.\/)+/, '');
    if (FORBIDDEN_MODULE.some((re) => re.test(path))) errors.push(`server module in ${relative(DIST, map)}: ${path}`);
  }
}

// 2. Names of server secrets and bindings.
for (const f of js) {
  const text = readFileSync(f, 'utf8');
  for (const name of FORBIDDEN_TEXT) if (text.includes(name)) errors.push(`'${name}' in ${relative(DIST, f)}`);
  if (/from\s*["']node:|require\(["']node:/.test(text)) errors.push(`node: import in ${relative(DIST, f)}`);
}

// 3. Sizes. First load = what index.html references (script, modulepreload, stylesheet).
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const initial = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => join(DIST, m[1]));
const firstLoad = initial.reduce((n, f) => n + gz(f), 0);
const allJs = js.reduce((n, f) => n + gz(f), 0);
const biggest = js.map((f) => [relative(DIST, f), gz(f)]).sort((a, b) => b[1] - a[1]).slice(0, 5);

console.log(`SPA build (gzip): first load ${kb(firstLoad)} kB (budget ${BUDGET_KB.firstLoad}), all JS ${kb(allJs)} kB (budget ${BUDGET_KB.allJs}), ${js.length} JS files`);
for (const [f, n] of biggest) console.log(`  ${kb(n).toString().padStart(6)} kB  ${f}`);
if (initial.length === 0) errors.push('index.html references no assets (pattern out of date?)');
if (kb(firstLoad) > BUDGET_KB.firstLoad) errors.push(`first load ${kb(firstLoad)} kB > budget ${BUDGET_KB.firstLoad} kB`);
if (kb(allJs) > BUDGET_KB.allJs) errors.push(`all JS ${kb(allJs)} kB > budget ${BUDGET_KB.allJs} kB`);

if (errors.length) {
  console.error(`\nSPA build check failed:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}
console.log('SPA build check: ok (no server code, within budget)');
