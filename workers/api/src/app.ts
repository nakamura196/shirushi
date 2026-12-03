/**
 * Shirushiの API の入口 (Hono)。
 *
 * 道と処理の本体は web/src/server/routes にあり、道の一覧 (table.ts) は scripts/gen-routes.mjs が作る。
 * 画面の Worker (Next) も同じ関数を呼ぶので、ここに規則を書き足さないこと。
 * 認証・送信元の確認・権限・例外 → HTTP の変換は、各ハンドラが lib/api-route.ts を通して行う。
 *
 * 受ける道:
 *   - /api/v1/*, /api/auth/*, /api/openapi, /api-docs  … Next と同じ道・同じ応答
 *   - /api/w/v1/*  … /api/v1/* と同じ処理 (頻繁に呼ばれる API の入口。#78 から画面が使っている)
 *
 * 計画: docs/design/vite-spa-migration.md の手順 B。
 */

import type { D1Database } from '@cloudflare/workers-types';
import { Hono } from 'hono';

import { legacyRedirect } from '@/config/legacy-host';
import { apiError } from '@/lib/api-core';
import { cookieJarFromRequest, runWithRequestContext, type AppEnv } from '@/server/request-context';
import { ROUTES, type RouteEntry, type RouteHandler } from '@/server/routes/table';

export interface Env extends AppEnv {
  /** Production data lives in Turso. Set both as secrets (same values as the Next Worker). */
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  /** Only for local dev and tests. Production has no D1 binding on purpose (see wrangler.jsonc). */
  DB?: D1Database;
  SHIRYO_SESSION_SECRET?: string;
  /**
   * The commit this Worker was built from. The Deploy workflow passes it (`wrangler deploy --var SHIRYO_BUILD:<sha>`)
   * and then checks that /api/w/v1 answers with it (2026-11-15: an old Worker's zone route had been catching
   * every save without anyone noticing). Unset on manual deploys; the header is then left out.
   */
  SHIRYO_BUILD?: string;
}

/** Response header that carries SHIRYO_BUILD. Read by .github/workflows/deploy.yml. */
export const BUILD_HEADER = 'X-Shiryo-Build';

// The database is chosen by web/src/storage/index.ts (getRepository → repositoryFromEnv: Turso when
// TURSO_DATABASE_URL is set, otherwise D1; an error when neither). 2026-11-14: this Worker once wrote to
// a stale D1 while production used Turso. Not imported here, so web's route tests can mock '@/storage'.

/** The hot-API prefix (#78). Same handlers as /api/v1. */
export const BASE = '/api/w/v1';

type App = Hono<{ Bindings: Env }>;

/** One table entry at one path: each exported method, then 405 for the others (as Next does). */
function mount(app: App, path: string, r: RouteEntry): void {
  for (const m of r.methods) {
    const handler = r.mod[m] as RouteHandler;
    app.on(m, path, (c) => handler(c.req.raw, { params: Promise.resolve(c.req.param() as Record<string, string>) }));
  }
  const allow = r.methods.includes('GET') && !r.methods.includes('HEAD') ? [...r.methods, 'HEAD'] : [...r.methods];
  app.all(path, () => new Response(null, { status: 405, headers: { Allow: allow.join(', ') } }));
}

export function createApp(): App {
  const app: App = new Hono<{ Bindings: Env }>();

  // 画面の Worker (next.config.ts の headers) と同じ守り。API の応答は、ハンドラが決めていなければ保存させない。
  app.use('*', async (c, next) => {
    await next();
    // ハンドラが返した Response の headers が書き換え不可のこともあるので、包み直してから足す。
    c.res = new Response(c.res.body, c.res);
    const h = c.res.headers;
    h.set('X-Frame-Options', 'DENY');
    h.set('Content-Security-Policy', "frame-ancestors 'none'");
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    h.set('Strict-Transport-Security', 'max-age=31536000');
    if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
    // どの版の Worker が答えたか。401・404・308 にも付く (配備後の確認はログインせずに見るため)。
    const build = c.env?.SHIRYO_BUILD;
    if (build) h.set(BUILD_HEADER, build);
  });

  // 旧ドメイン (SHIRYO_LEGACY_HOSTS) の API は、Next の middleware と同じく新ドメインの同じ道へ 308 で送る。
  // 画面の転送はゾーンの転送ルールが受け持つ (Worker を起動しない)。これはそのルールが無いときの保険。
  app.use('*', async (c, next) => {
    const moved = legacyRedirect(new URL(c.req.url), (c.env ?? {}) as unknown as NodeJS.ProcessEnv);
    if (moved) return c.redirect(moved, 308);
    await next();
  });

  // いまのリクエストの Cookie と環境を、web/src のサーバのコードへ渡す (server/request-context.ts)。
  // 鍵が無いまま動くと、開発用の既知の鍵で Cookie を確かめることになる。どの道でも必ず止める。
  app.use('*', async (c, next) => {
    const secret = c.env.SHIRYO_SESSION_SECRET;
    if (!secret || secret.length < 16) {
      console.error('[api] SHIRYO_SESSION_SECRET is not set');
      return apiError(500, 'Internal error');
    }
    const jar = cookieJarFromRequest(c.req.raw);
    await runWithRequestContext({ env: c.env, cookies: async () => jar }, next);
    c.res = new Response(c.res.body, c.res);
    jar.applyTo(c.res.headers);
  });

  for (const r of ROUTES) {
    mount(app, r.path, r);
    if (r.path.startsWith('/api/v1/')) mount(app, `/api/w${r.path.slice('/api'.length)}`, r);
  }

  app.notFound(() => apiError(404, 'Not found'));
  app.onError((err) => {
    console.error('[api] unhandled error:', err);
    return apiError(500, 'Internal error');
  });
  return app;
}
