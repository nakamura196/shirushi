/**
 * D1 の書き込み行数 (`meta.rows_written`) を数えてログに出す。**開発時の計測専用。**
 *
 * D1 の無料枠はアカウント全体で 1 日 10 万行 (~/git/CLAUDE.md の D1 の節)。
 * 一括投入の前に、実際の API 経路で何行書くかを手元の D1 で実測するために使う。
 * 式で見積もると、コマ数の更新・控え (snapshot)・履歴 (activity)・API キーの
 * 最終利用時刻のような「注記以外の書き込み」を落としやすい。
 *
 * `SHIRYO_COUNT_WRITES=1` で dev サーバを起動したときだけ有効。
 * 1 リクエストごとの内訳ではなく、プロセスの通算を出す (差分を取って使う)。
 *
 *   [d1-writes] +17 (total 1234)
 *
 * 書き込みは run / all / batch だけを通る (first は meta を返さないが、
 * storage/d1 に RETURNING 付きの書き込みは無い)。
 *
 * **実物のメソッドを上書きする形は使えない。** 開発時の D1 は別プロセスへの中継
 * (getPlatformProxy) で、代入が黙って無視される (2026-09-27 に確認)。そこで
 * 文 (statement) を包み、batch に渡す直前に中身の文へ戻す。
 */

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

let total = 0;

function add(n: number | undefined): void {
  if (!n) return;
  total += n;
  console.log(`[d1-writes] +${n} (total ${total})`);
}

type Meta = { meta?: { rows_written?: number } };

const INNER = Symbol('inner');
type Wrapped = D1PreparedStatement & { [INNER]: D1PreparedStatement };

function wrap(stmt: D1PreparedStatement): D1PreparedStatement {
  const w = {
    [INNER]: stmt,
    bind: (...args: unknown[]) => wrap(stmt.bind(...args)),
    first: (col?: string) => (col === undefined ? stmt.first() : stmt.first(col)),
    raw: (opts?: { columnNames?: boolean }) => stmt.raw(opts as { columnNames: true }),
    run: async () => {
      const r = await stmt.run();
      add((r as Meta).meta?.rows_written);
      return r;
    },
    all: async () => {
      const r = await stmt.all();
      add((r as Meta).meta?.rows_written);
      return r;
    },
  };
  return w as unknown as Wrapped;
}

export function countWrites(db: D1Database): D1Database {
  const w = {
    prepare: (query: string) => wrap(db.prepare(query)),
    batch: async (stmts: D1PreparedStatement[]) => {
      const rs = await db.batch(stmts.map((s) => (s as Wrapped)[INNER] ?? s));
      add(rs.reduce((n: number, r: unknown) => n + ((r as Meta).meta?.rows_written ?? 0), 0));
      return rs;
    },
    exec: (query: string) => db.exec(query),
    dump: () => db.dump(),
    withSession: (...args: unknown[]) => (db as unknown as { withSession: (...a: unknown[]) => unknown }).withSession(...args),
  };
  return w as unknown as D1Database;
}
