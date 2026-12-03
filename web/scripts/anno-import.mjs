/**
 * Runs the anno → Studio migration CLI (src/migrate/anno/cli.ts).
 *
 * The CLI reuses domain code that imports with `@/…` and without extensions, which Node cannot run
 * directly, so it is bundled with esbuild first (packages stay external and load from node_modules).
 *
 *   node scripts/anno-import.mjs <fixture|prefetch|plan|apply|verify|rollback> …
 *
 * Runbook: docs/design/anno-merge-runbook.md.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const out = 'node_modules/.cache/anno-import/cli.mjs';
mkdirSync('node_modules/.cache/anno-import', { recursive: true });
await build({
  entryPoints: ['src/migrate/anno/cli.ts'],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  logLevel: 'warning',
});
await import(pathToFileURL(out).href);
