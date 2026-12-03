/**
 * Turso の中身を SQL のダンプとして書き出す。日次バックアップ（.github/workflows/backup-turso.yml）用。
 *
 * `wrangler d1 export` / `sqlite3 .dump` に当たる。出力は SQLite にそのまま流せる形
 * （CREATE → INSERT → 索引の順、全体を 1 トランザクション）。docs/BACKUP.md の復元手順で使う。
 *
 *   op run --env-file=.env.local -- node scripts/turso-dump.mjs > dump.sql
 *
 * 要る環境変数: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN（読み取り専用のトークンで足りる）
 * 手元の SQLite ファイルでも試せる: TURSO_DATABASE_URL=file:/path/to/db.sqlite
 */
import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error('TURSO_DATABASE_URL が設定されていません。');
  process.exit(1);
}
// 整数は bigint で受ける（number だと 2^53 を超える値が丸まる）
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: 'bigint' });

const out = [];
const write = (s) => out.push(s);

/** SQLite の値を SQL のリテラルにする */
function literal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    const bytes =
      v instanceof ArrayBuffer
        ? new Uint8Array(v)
        : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `X'${Buffer.from(bytes).toString('hex')}'`;
  }
  return `'${String(v).replaceAll("'", "''")}'`;
}
const ident = (name) => `"${name.replaceAll('"', '""')}"`;

// sqlite_* と libsql の内部表は除く（復元先で作り直される）
const objects = (
  await db.execute(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'libsql_%' AND name NOT LIKE '_litestream_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, name"
  )
).rows.map((r) => ({ type: String(r.type), name: String(r.name), sql: String(r.sql) }));

const PAGE = 1000;
const counts = {};
write('PRAGMA foreign_keys=OFF;');
write('BEGIN TRANSACTION;');
for (const o of objects.filter((o) => o.type === 'table')) {
  write(`${o.sql};`);
  const t = ident(o.name);
  let n = 0;
  const emit = (rows, cols) => {
    for (const row of rows) {
      write(`INSERT INTO ${t} VALUES(${cols.map((c, i) => literal(row[i])).join(',')});`);
      n++;
    }
  };
  try {
    // rowid で区切って少しずつ読む（1 回の応答を小さく保つ）
    let last = null;
    for (;;) {
      const rs = await db.execute({
        sql: `SELECT rowid AS __rowid, * FROM ${t} ${last === null ? '' : 'WHERE rowid > ?'} ORDER BY rowid LIMIT ${PAGE}`,
        args: last === null ? [] : [last],
      });
      const cols = rs.columns.slice(1);
      emit(
        rs.rows.map((r) => cols.map((_, i) => r[i + 1])),
        cols
      );
      if (rs.rows.length < PAGE) break;
      last = rs.rows[rs.rows.length - 1][0];
    }
  } catch (e) {
    // WITHOUT ROWID の表には rowid が無い。まとめて読む
    if (n > 0 || !/rowid/i.test(String(e))) throw e;
    const rs = await db.execute(`SELECT * FROM ${t}`);
    emit(rs.rows, rs.columns);
  }
  counts[o.name] = n;
}
for (const o of objects.filter((o) => o.type !== 'table')) write(`${o.sql};`);
write('COMMIT;');

process.stdout.write(out.join('\n') + '\n');
// 件数は標準エラーへ（ダンプには混ぜない）。中身は出さない
console.error(
  Object.entries(counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
);
db.close();
