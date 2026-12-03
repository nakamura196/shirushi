/**
 * REST API (/api/v1) の共通部分。
 *
 * **資格情報は 2 通り、口は 1 つ。**
 *   - API キー (Authorization: Bearer) … CLI・他システムからの一括登録
 *   - セッション Cookie                … ブラウザのエディタ
 * どちらも同じルートを通る。画面と CLI が同じコードを叩くので、片方だけ壊れる
 * ということが起きにくい。
 *
 * 人のキー自体には権限を持たせない。キーの持ち主が持つプロジェクト権限がそのまま効く。
 *
 * **プロジェクトの連携用キー** (`shp_`, migrations/0028) は人に付かない。
 * 1 つのプロジェクトを閲覧者として読むことしかできず、`withProjectRead` で
 * 包んだ入口でしか通らない。ほかの入口は 401 を返す (入口ごとに許す形にして、
 * 新しい入口を足したときに黙って読めるようにならないようにする)。
 *
 * Next に依存しない。Next の route は lib/api.ts (Next の request context を登録する) を通し、
 * Hono の Worker (workers/api) は同じハンドラを直接呼ぶ。
 */

import { sessionUser } from '@/auth';
import { getRepository } from '@/storage';
import { apiError, runApi, type ApiContext, type ApiMode, type ErrorWriter, type ReadContext } from './api-core';

export * from './api-core';

type RouteCtx = { params: Promise<Record<string, string>> };

/** 認証と、例外 → HTTP の変換をまとめる。 */
export function withAuth(
  handler: (request: Request, ctx: ApiContext, route: RouteCtx) => Promise<Response>,
) {
  return runWith(handler, 'auth');
}

/**
 * ログイン・人のキーに加えて、**プロジェクトの連携用キーでも通す**読み取り用。
 * 外のシステムが取り込みに使う入口 (書き出し・差分) だけをこれで包む。
 * `ctx.user` は連携用キーなら null。ハンドラは必ず `requireProjectRole` を呼ぶこと
 * (連携用キーは、そのキーのプロジェクト以外を 404 にし、viewer より上の権限を断る)。
 */
export function withProjectRead(
  handler: (request: Request, ctx: ReadContext, route: RouteCtx) => Promise<Response>,
  opts: { errors?: ErrorWriter } = {},
) {
  return runWith(handler, 'projectRead', opts.errors);
}

/**
 * 未ログインでも通す読み取り用。`ctx.user` が null になりうる。
 *
 * **公開プロジェクトは未ログインでも読める** (domain/access.ts) のに、`withAuth` は
 * その判定に届く前に 401 を返していた。画面はサーバ側で描くページなら読めたが、
 * ブラウザから API を叩く検索だけが使えなかった (2026-09 ペルソナ評価 S-14)。
 *
 * 権限の判定はしない。ハンドラが必ず `requireProjectRole` を呼ぶこと
 * (限定プロジェクトは未ログインなら 404 になる)。
 * API キーを**付けたのに**通らない時は、未ログイン扱いにせず 401 を返す。
 * 失効したキーで黙って公開データだけが返ると、呼び出し側が気づけない。
 */
export function withOptionalAuth(
  handler: (request: Request, ctx: ReadContext, route: RouteCtx) => Promise<Response>,
) {
  return runWith(handler, 'optional');
}

function runWith<C extends ReadContext>(
  handler: (request: Request, ctx: C, route: RouteCtx) => Promise<Response>,
  mode: ApiMode,
  fail: ErrorWriter = apiError,
) {
  return (request: Request, route: RouteCtx): Promise<Response> =>
    runApi<C>(
      request,
      async () => ({ repo: await getRepository(), sessionUser }),
      mode,
      (ctx) => handler(request, ctx, route),
      fail,
    );
}
