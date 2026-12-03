/**
 * The SPA build (stage 1, docs/design/vite-spa-migration.md). Lives next to Next until the switch:
 * `next build` ignores this file, and this build ignores `src/app/**` except the page bodies and
 * client components the SPA routes import.
 *
 *   npm run spa:dev    — Vite dev server; /api is proxied to `wrangler dev` of workers/api (SPA_API, default :8787)
 *   npm run spa:build  — static files in dist-spa/
 *
 * Next-only imports are pointed at small SPA versions (src/spa/shims), so a client component or page
 * body keeps its import lines and runs under both stacks.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const src = fileURLToPath(new URL('./src', import.meta.url));
const shim = (name: string) => `${src}/spa/shims/${name}`;

/** Next serves `src/app/icon.svg` at `/icon.svg` (file convention); the SPA build copies the same file there. */
const appIcon = {
  name: 'app-icon',
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: Buffer }) => void }) {
    this.emitFile({ type: 'asset', fileName: 'icon.svg', source: readFileSync(`${src}/app/icon.svg`) });
  },
};

/**
 * Values the browser code reads as `process.env.X`. Next inlines NEXT_PUBLIC_* at build time; the site
 * name and description come from SHIRYO_SITE_* (constants/metadata.ts). Everything else is undefined
 * in the browser, as under Next.
 */
const PUBLIC_ENV = /^(NEXT_PUBLIC_|SHIRYO_SITE_(NAME|DESC)_)/;

export default defineConfig(({ mode }) => {
  // .env.production is the deploy configuration (committed); .env.local stays out (op:// references).
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const define: Record<string, string> = {
    'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development'),
  };
  for (const [k, v] of Object.entries(env)) {
    if (PUBLIC_ENV.test(k)) define[`process.env.${k}`] = JSON.stringify(v);
  }
  // The build shown in the footer and the koui menu (lib/build-info.ts): the commit and when this build ran.
  let sha = '';
  try {
    sha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    // not a git checkout: show the time only
  }
  define['process.env.NEXT_PUBLIC_BUILD_SHA'] = JSON.stringify(sha);
  define['process.env.NEXT_PUBLIC_BUILD_TIME'] = JSON.stringify(
    `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
  );

  return {
    plugins: [react(), appIcon],
    // Only the env files above; no VITE_ prefix convention.
    envPrefix: 'SPA_PUBLIC_',
    define,
    resolve: {
      alias: [
        { find: /^@\/i18n\/routing$/, replacement: shim('routing.tsx') },
        { find: /^next\/navigation$/, replacement: shim('next-navigation.ts') },
        { find: /^next-intl\/server$/, replacement: shim('next-intl-server.ts') },
        { find: /^next-intl$/, replacement: shim('next-intl.ts') },
        { find: /^@\//, replacement: `${src}/` },
      ],
    },
    build: {
      outDir: 'dist-spa',
      emptyOutDir: true,
      // Source maps are written for scripts/check-spa-build.mjs (it reads which modules were bundled) but not
      // published: `hidden` leaves no sourceMappingURL in the JS, and public/.assetsignore keeps the .map files
      // out of the upload. Same as Next today (no browser source maps in production).
      sourcemap: 'hidden',
      // Read by scripts/build-static-docs.mjs (the CSS of the docs chunk); not uploaded (.assetsignore).
      manifest: true,
    },
    server: {
      port: Number(process.env.SPA_PORT ?? 5173),
      // `xfwd` sends X-Forwarded-Host (the page's host): wrangler dev sees its own host, and without it
      // the API's same-site check (lib/api-core.ts isForeignOrigin) refused every write. `vite preview` uses the same.
      proxy: {
        '/api': { target: process.env.SPA_API ?? 'http://localhost:8787', xfwd: true },
        '/api-docs': { target: process.env.SPA_API ?? 'http://localhost:8787', xfwd: true },
      },
    },
  };
});
