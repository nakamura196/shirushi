#!/usr/bin/env node
/**
 * Writes the docs pages as static HTML into dist-spa/ (run by `npm run spa:build` after `vite build`).
 * Plan: docs/design/vite-spa-migration.md, condition 4 and step E.
 *
 * For each doc in scripts/build-docs.mjs and each locale: `docs/<slug>.html` (ja, unprefixed) and
 * `<locale>/docs/<slug>.html`. The asset server serves `/docs/usage` from `docs/usage.html` without a redirect
 * (html_handling "auto-trailing-slash"; an `index.html` in a folder would 307 to `/docs/usage/`).
 *
 * Each file is the SPA's index.html with the rendered page inside #root and the CSS of the docs chunk
 * (the title stays the site title, as on Next: no page overrides the layout's metadata). Readable without
 * JavaScript. With JavaScript, the SPA boots as on any page: the locale rule
 * (cookie / browser language may send `/docs/usage` to `/en/docs/usage`, as the Next middleware did), then
 * the `docs/:slug` route renders the same body with the real header.
 *
 * The page body is the one Next renders (src/app/[locale]/docs/[slug]/body.tsx), bundled here with esbuild
 * for Node; only its `Link` is replaced by a plain link (scripts/static-docs/routing.tsx).
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const dist = join(web, 'dist-spa');
const src = join(web, 'src');
const LOCALES = ['ja', 'en'];
const DEFAULT_LOCALE = 'ja';
const BODY_MODULE = 'src/app/[locale]/docs/[slug]/body.tsx';

// 1. Bundle the prerender entry for Node.
const tmp = join(web, 'node_modules', '.cache', 'static-docs');
mkdirSync(tmp, { recursive: true });
const out = join(tmp, 'entry.mjs');
await build({
  entryPoints: [join(here, 'static-docs', 'entry.tsx')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  logLevel: 'warning',
  // CSS imports of the body: the browser gets them from the Vite build (below), not from here.
  loader: { '.css': 'empty' },
  packages: 'external',
  plugins: [
    {
      name: 'aliases',
      setup(b) {
        b.onResolve({ filter: /^@\/i18n\/routing$/ }, () => ({ path: join(here, 'static-docs', 'routing.tsx') }));
        b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: join(src, 'spa', 'shims', 'next-navigation.ts') }));
        b.onResolve({ filter: /^@\// }, async (args) =>
          b.resolve('./' + args.path.slice(2), { resolveDir: src, kind: args.kind }),
        );
      },
    },
  ],
});
const { render, DOCS } = await import(pathToFileURL(out).href);

// 2. The CSS the docs chunk loads (Vite manifest), so the page is styled without JavaScript.
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'));
const css = new Set();
const seen = new Set();
const collect = (key) => {
  if (seen.has(key) || !manifest[key]) return;
  seen.add(key);
  for (const c of manifest[key].css ?? []) css.add('/' + c);
  for (const i of manifest[key].imports ?? []) collect(i);
};
collect(BODY_MODULE);
if (!seen.has(BODY_MODULE)) throw new Error(`static docs: ${BODY_MODULE} is not in the Vite manifest (is the docs route lazy?)`);

const shell = readFileSync(join(dist, 'index.html'), 'utf8');
const ROOT = '<div id="root"></div>';
if (!shell.includes(ROOT)) throw new Error('static docs: <div id="root"></div> not found in dist-spa/index.html');

// 3. One file per doc and locale.
const written = [];
for (const doc of DOCS) {
  for (const locale of LOCALES) {
    const links = [...css].filter((h) => !shell.includes(h)).map((h) => `<link rel="stylesheet" crossorigin href="${h}">`).join('\n    ');
    const html = shell
      .replace('<html lang="ja">', `<html lang="${locale}">`)
      .replace('</head>', `  ${links}\n  </head>`)
      .replace(ROOT, `<div id="root">${render(doc.slug, locale)}</div>`);
    const rel = locale === DEFAULT_LOCALE ? `docs/${doc.slug}.html` : `${locale}/docs/${doc.slug}.html`;
    mkdirSync(dirname(join(dist, rel)), { recursive: true });
    writeFileSync(join(dist, rel), html);
    written.push(rel);
  }
}
rmSync(tmp, { recursive: true, force: true });
console.log(`static docs: ${written.join(', ')}`);
