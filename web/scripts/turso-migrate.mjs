/**
 * migrations/*.sql を Turso に順に流す。本番のデータベースは Turso (docs/TURSO.md)。
 *
 * D1 の `wrangler d1 migrations apply` に当たる。流した分は `_migrations` 表に記録し、
 * 2 回目からは未適用のものだけを流す。1 本ごとに 1 トランザクション。
 *
 *   op run --env-file=.env.local -- node scripts/turso-migrate.mjs
 *
 * 要る環境変数: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN
 */
import { createClient } from '@libsql/client/web';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error('TURSO_DATABASE_URL が設定されていません。');
  process.exit(1);
}
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

await db.execute('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
const done = new Set((await db.execute('SELECT name FROM _migrations')).rows.map((r) => String(r.name)));

const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
let applied = 0;
for (const f of files) {
  if (done.has(f)) continue;
  const sql = readFileSync(dir + f, 'utf8');
  // 1 本 = 1 トランザクション。途中で落ちたら、その 1 本は丸ごと戻る。
  const tx = await db.transaction('write');
  try {
    await tx.executeMultiple(sql);
    await tx.execute({ sql: 'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', args: [f, new Date().toISOString()] });
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    console.error(`失敗: ${f}\n${e instanceof Error ? e.message : e}`);
    process.exit(1);
  } finally {
    tx.close();
  }
  console.log(`適用: ${f}`);
  applied++;
}
console.log(applied ? `${applied} 本を適用しました。` : '未適用の migration はありません。');
db.close();
