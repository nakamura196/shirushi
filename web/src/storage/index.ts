/**
 * ストレージドライバの factory。
 *
 * **本番のデータは Turso にある** (TURSO_DATABASE_URL が秘密として入っている)。
 * D1 の `shiryo-studio` は 2026-10-05 で止まった古い写しで、本番では使わない。
 * 2026-11-14、Hono の Worker を D1 に繋いだまま出し、保存が失敗した。
 * データベースの選び方は、ここ 1 か所にだけ書く (Next も Hono もこれを呼ぶ)。
 *
 * D1 はリクエストスコープ (バインディングがプロセスではなく毎リクエストの
 * Cloudflare コンテキストに載る) なので、モジュールレベルにキャッシュしない。
 * 毎回この薄いラッパを作り直す — 生成コストはほぼ無く、古いバインディングを
 * 使い回す事故を構造的に防げる。yoyaku-board と同じ作法。
 */

import { requestContext, type AppEnv } from '@/server/request-context';

import { createD1Repository } from './d1';
import { countWrites } from './count-writes';
import { tursoClient } from './turso/client';
import { createTursoD1 } from './turso/d1-compat';
import type { Repository } from './types';

/**
 * Turso when TURSO_DATABASE_URL is set, otherwise the D1 binding. Null when neither is configured,
 * so the caller can fail instead of writing somewhere else.
 */
export function repositoryFromEnv(env: AppEnv): Repository | null {
  if (env.TURSO_DATABASE_URL) {
    const client = tursoClient({ TURSO_DATABASE_URL: env.TURSO_DATABASE_URL, TURSO_AUTH_TOKEN: env.TURSO_AUTH_TOKEN });
    return createD1Repository(createTursoD1(client));
  }
  if (!env.DB) return null;
  return createD1Repository(env.SHIRYO_COUNT_WRITES === '1' ? countWrites(env.DB) : env.DB);
}

export async function getRepository(): Promise<Repository> {
  const repo = repositoryFromEnv((await requestContext()).env);
  if (!repo) throw new Error('No database configured (TURSO_DATABASE_URL or the DB binding)');
  return repo;
}
