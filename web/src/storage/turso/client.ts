/**
 * Turso への接続。本番のデータベース (docs/TURSO.md)。
 *
 * `@libsql/client/web` は HTTP だけで話す版で、ネイティブの部品が要らない。
 * サーバレス関数でそのまま動く。
 *
 * D1 と違い接続はプロセスの中で使い回せる (リクエストごとのバインディングではない)。
 * ただ HTTP クライアントなので、作り直しても安い。モジュール変数に 1 つ持つ。
 */

import { createClient, type Client } from '@libsql/client/web';

let cached: Client | undefined;

export function tursoClient(env: { TURSO_DATABASE_URL?: string; TURSO_AUTH_TOKEN?: string; [key: string]: unknown } = process.env): Client {
  if (cached) return cached;
  const url = env.TURSO_DATABASE_URL;
  if (!url) throw new Error('TURSO_DATABASE_URL が設定されていません。');
  cached = createClient({ url, authToken: env.TURSO_AUTH_TOKEN });
  return cached;
}
