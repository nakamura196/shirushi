/**
 * API ルート (`app/api/v1/**​/route.ts`) を実際に呼ぶためのテスト土台。
 *
 * ## なぜ要るのか
 *
 * テストがあるのは `domain/` の純関数と `storage/d1/` だけで、ルートは素通りだった。
 * そのため **HTTP の振る舞い**（権限で弾く / 409 を返す / 400 の文言）は、
 * 実際に叩くまで確かめられない。復元の版チェックを入れた時、判定そのものは
 * `domain/revision.ts` に切り出して固定できたが、**409 が本当に返るかは
 * ルートを起動して curl するまで分からなかった** (docs/TODO.md H)。
 *
 * ## 何を差し替えるか
 *
 * ルートが外の世界に触るのは 2 か所だけ:
 *   - `@/storage` の `getRepository()`  … D1 バインディング
 *   - `@/auth/session` の `readSession()` … Cookie (next/headers)
 *
 * この 2 つを差し替えれば、ルート本体・`withAuth`・権限判定・例外 → HTTP の変換は
 * **すべて本物が動く**。差し替えを増やすほどテストは「本物を通っていない」ものに
 * なるので、ここは 2 つで止める。API キーの経路は差し替えない — 本物の
 * `hashApiKey` とリポジトリを通す (キーの取り違えはここでしか捕まらない)。
 *
 * ## 使い方
 *
 * `vi.mock` はテストファイルの先頭に巻き上げられるため、**各テストファイルに
 * この 2 行を書く**必要がある (ここから export した関数では代用できない):
 *
 * ```ts
 * vi.mock('@/storage', () => ({ getRepository: async () => routeState.repo }));
 * vi.mock('@/auth/session', () => ({ readSession: async () => ({ userId: routeState.userId, sessionVersion: 0 }) }));
 * ```
 *
 * `routeState` は動的 import で読むこと (巻き上げの都合で、外の変数は factory から
 * 見えない)。実際の書き方は `snapshots.route.test.ts` を参照。
 */

import { newApiKey, PROJECT_KEY_PREFIX } from '@/lib/apikey';
import { createTestRepo, seedProject, type SeededProject } from '@/storage/testing/harness';
import type { FakeD1Database } from '@/storage/testing/d1-fake';
import type { Repository, User } from '@/storage/types';

/**
 * 差し替え先の置き場。`vi.mock` の factory から動的 import で読む。
 * **モジュール 1 個を可変にするだけ**にしてあるのは、factory が巻き上げられて
 * テストファイルのローカル変数を見られないため。
 */
export const routeState: { repo: Repository | null; userId: string | null } = {
  repo: null,
  userId: null,
};

export interface RouteTest extends SeededProject {
  repo: Repository;
  db: FakeD1Database;
  /** 以降のリクエストをこの人として送る (セッション Cookie 相当)。 */
  as(user: User | null): void;
  /** この人の API キーを 1 本発行して平文を返す (Authorization: Bearer 用)。 */
  issueApiKey(user: User): Promise<string>;
  /** このプロジェクト (既定は seed のもの) の連携用キーを 1 本発行して平文を返す。 */
  issueProjectKey(projectId?: string): Promise<string>;
}

/** まっさらな DB とプロジェクト 1 つを用意し、差し替えを仕込む。 */
export async function createRouteTest(tag = 'a'): Promise<RouteTest> {
  const t = createTestRepo();
  const seeded = await seedProject(t.repo, tag);
  routeState.repo = t.repo;
  routeState.userId = seeded.owner.id;

  return {
    ...seeded,
    repo: t.repo,
    db: t.db,
    as(user) {
      routeState.userId = user?.id ?? null;
    },
    async issueApiKey(user) {
      const { key, hash, prefix } = newApiKey();
      await t.repo.createApiKey(user.id, 'test', prefix, hash);
      return key;
    },
    async issueProjectKey(projectId = seeded.project.id) {
      const { key, hash, prefix } = newApiKey(PROJECT_KEY_PREFIX);
      await t.repo.createProjectApiKey(projectId, seeded.owner.id, 'test', prefix, hash);
      return key;
    },
  };
}

/** 認証を一切付けずに呼ぶ (401 を確かめる時に使う)。 */
export function anonymous(): void {
  routeState.userId = null;
}

type Handler = (req: Request, route: { params: Promise<Record<string, string>> }) => Promise<Response>;

export interface CallOptions {
  method?: string;
  /** ルートの動的セグメント (`[id]` → `{ id: '…' }`)。 */
  params?: Record<string, string>;
  /** JSON ボディ。省略するとボディ無し。 */
  body?: unknown;
  /** クエリ文字列 (`?q=花` の `q=花` の部分、または `{ q: '花' }`)。 */
  query?: Record<string, string | number | boolean | undefined>;
  /** API キーで送る (省略時はセッション扱い)。 */
  apiKey?: string;
  /** ブラウザが付ける送信元 (`Origin` ヘッダ)。 */
  origin?: string;
}

/**
 * ルートを呼ぶ方法。既定はルートの export をそのまま呼ぶ (Next と同じ呼び方)。
 * workers/api のテストは、これを Hono の Worker を通す呼び方に差し替え、
 * 同じテストを両方の入口で流す (workers/api/src/route-dispatch.setup.ts)。
 */
export type RouteDispatcher = (handler: Handler, req: Request, params: Record<string, string>) => Promise<Response>;

let dispatch: RouteDispatcher = (handler, req, params) => handler(req, { params: Promise.resolve(params) });

export function setRouteDispatcher(d: RouteDispatcher): void {
  dispatch = d;
}

/** ルートを呼ぶ。返るのは本物の `Response`。 */
export async function call(handler: Handler, opts: CallOptions = {}): Promise<Response> {
  const url = new URL('https://test.invalid/api/v1/x');
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const headers = new Headers();
  if (opts.apiKey) headers.set('authorization', `Bearer ${opts.apiKey}`);
  if (opts.body !== undefined) headers.set('content-type', 'application/json');
  if (opts.origin) headers.set('origin', opts.origin);

  const req = new Request(url, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return dispatch(handler, req, opts.params ?? {});
}

/** 応答を `{ status, body }` にほどく。JSON でなければ body は文字列。 */
export async function callJson(
  handler: Handler,
  opts: CallOptions = {},
): Promise<{ status: number; body: any }> {
  const res = await call(handler, opts);
  const text = await res.text();
  try {
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status: res.status, body: text };
  }
}
