#!/usr/bin/env node
/**
 * Checks the Hono studio Worker bundle in dist/ (run by `npm run build:check` after `wrangler deploy --dry-run --outdir dist`).
 *
 * 1. No Next, OpenNext, React, or UI/SPA modules in the Worker bundle (from dist/index.js.map).
 *    Caught a real transitive leak on 2026-11-13: `web/src/lib/metadata.ts` imported `./api` -> `server/next-context.ts`,
 *    pulling `next`, `react`, and `@opennextjs/cloudflare` (~188 KiB) past non-transitive source regex checks.
 * 2. Bundle size budget (raw and gzip KiB) to protect Worker startup time on the free tier.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = process.env.WORKER_DIST ?? new URL('../dist/', import.meta.url).pathname;

const BUDGET_KIB = {
  /**
   * 2026-11-13: 651.3 KiB raw, 144.1 KiB gzip. Raise intentionally here when warranted.
   * 2026-11-16: main had reached ~165 KiB gzip; the email send limit (PR #64) adds ~0.4 KiB.
   * Raised to leave room for small features. The free plan's hard limit is 3 MiB compressed.
   */
  raw: 800,
  gzip: 180,
};

const FORBIDDEN_MODULE = [
  /(^|\/)web\/src\/(app|components|spa)\//,
  /(^|\/)web\/src\/(server\/next-context\.ts|lib\/api\.ts)$/,
  /node_modules\/(next|next-intl|@opennextjs\/[^/]+|react|react-dom|react-router|openseadragon|onnxruntime-web|server-only)\//,
];

const js = readFileSync(join(DIST, 'index.js'));
const map = JSON.parse(readFileSync(join(DIST, 'index.js.map'), 'utf8'));

const kib = (n) => Math.round((n / 1024) * 10) / 10;
const rawKib = kib(js.length);
const gzipKib = kib(gzipSync(js).length);
const errors = [];

for (const s of map.sources) {
  const path = s.replace(/^(\.\.\/)+/, '');
  if (FORBIDDEN_MODULE.some((re) => re.test(path))) {
    errors.push(`forbidden module in Worker bundle: ${path}`);
  }
}

console.log(
  `Worker build: ${rawKib} KiB (budget ${BUDGET_KIB.raw}), gzip ${gzipKib} KiB (budget ${BUDGET_KIB.gzip}), ${map.sources.length} modules`,
);

if (rawKib > BUDGET_KIB.raw) errors.push(`raw size ${rawKib} KiB > budget ${BUDGET_KIB.raw} KiB`);
if (gzipKib > BUDGET_KIB.gzip) errors.push(`gzip size ${gzipKib} KiB > budget ${BUDGET_KIB.gzip} KiB`);

if (errors.length) {
  console.error(`\nWorker build check failed:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}
console.log('Worker build check: ok (no Next/UI code, within budget)');
