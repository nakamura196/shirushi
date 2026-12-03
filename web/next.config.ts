import type { NextConfig } from 'next';

import createNextIntlPlugin from 'next-intl/plugin';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

/**
 * `next dev` に Cloudflare のバインディング (D1 = env.DB) を繋ぐ。
 *
 * これが無いと開発サーバでは `getCloudflareContext()` が失敗する。
 * このアプリはストレージ層 (src/storage/index.ts) が必ずそこを通るので、
 * ログインのコールバックを含め、DB に触る画面がすべて 500 になる。
 *
 * ローカルの D1 実体は .wrangler/state 配下に作られる:
 *   npx wrangler d1 migrations apply shiryo-studio --local
 */
// When TURSO_DATABASE_URL is set the app talks to Turso, so the local D1 binding is not needed.
if (!process.env.TURSO_DATABASE_URL) initOpenNextCloudflareForDev();

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // サブディレクトリでのホスティングに対応
  basePath,
  // ほかのサイトの枠の中に表示させない (見えないボタンを押させる攻撃の対策) など、全ページ共通の応答ヘッダ。
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
    ];
  },
  /**
   * 頻繁に呼ぶ道は、本番では /api/w/ を別の Worker (workers/api, Hono) が受ける。
   * その Worker が前に居ないとき (開発サーバ、経路を外して戻したとき) に備えて、
   * ここで同じ処理の /api/v1 へ書き換える。受ける道は workers/api/src/app.ts と揃えること。
   */
  async rewrites() {
    return [
      { source: '/api/w/v1/chars/:id', destination: '/api/v1/chars/:id' },
      { source: '/api/w/v1/canvases/:id/koui-claim', destination: '/api/v1/canvases/:id/koui-claim' },
      { source: '/api/w/v1/canvases/:id/revision', destination: '/api/v1/canvases/:id/revision' },
    ];
  },
  turbopack: {
    // **root を明示する。** worktree を兄弟ディレクトリに作ると
    // (../shiryo-studio-<topic>/web) Turbopack が workspace root を
    // 誤推定し、"We couldn't find the Next.js package" でビルドが落ちる。
    root: __dirname,
  },
  // Cloudflare 版の組み立て (opennextjs-cloudflare) は、Turso の部品のうち Workers 向けの
  // `@libsql/isomorphic-ws/web.mjs` を読む。Next.js の写しは Node 向けの node.mjs しか拾わず、
  // "Could not resolve @libsql/isomorphic-ws" で組み立てが落ちていた (PR #34 以降)。
  outputFileTracingIncludes: {
    '/**': ['./node_modules/@libsql/isomorphic-ws/web.*'],
  },
};

export default withNextIntl(nextConfig);
