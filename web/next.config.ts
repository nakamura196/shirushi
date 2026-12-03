import type { NextConfig } from 'next';

import createNextIntlPlugin from 'next-intl/plugin';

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
};

export default withNextIntl(nextConfig);
