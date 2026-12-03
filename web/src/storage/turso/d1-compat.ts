/**
 * D1 の形をした薄い皮。中身は Turso (libSQL)。
 *
 * 本番のデータは Turso にある (docs/TURSO.md)。
 * `storage/d1/*` の SQL は 1 行も変えず、この皮の上でそのまま動かすのが目的。
 * 両方とも SQLite なので SQL の方言は同じ。違いは呼び出しの形だけで、それをここで吸収する。
 *
 * 写しているのは `storage/d1` が実際に使うメソッドだけ:
 *   prepare().bind() / first() / all() / run() / raw()、batch()、exec()
 * `withSession` / `dump` は使っていないので持たない (呼ばれたら型検査で気づく)。
 *
 * D1 と合わせてあるもの:
 *   - `batch()` は 1 トランザクション。どれか落ちたら全部戻る
 *   - `undefined` のバインドは拒否する (libSQL は黙って null にするので、D1 で落ちる書き方を見逃す)
 *   - 結果は `{ success, results, meta: { changes, last_row_id } }`
 *
 * 合わせていないもの: `meta.rows_written` (Turso は返さない。書き込み量の実測は D1 側でやる)。
 */

import type { Client, InStatement, ResultSet } from '@libsql/client';
import type { D1Database } from '@cloudflare/workers-types';

type Value = string | number | bigint | boolean | null | ArrayBuffer | Uint8Array;

interface D1Meta {
  changes: number;
  last_row_id: number;
  rows_read: number;
  rows_written: number;
  duration: number;
  changed_db: boolean;
  size_after: number;
}

interface D1Result<T> {
  success: true;
  results: T[];
  meta: D1Meta;
}

function checkValues(values: unknown[]): Value[] {
  for (const v of values) {
    if (v === undefined) throw new TypeError('D1_TYPE_ERROR: Type \'undefined\' not supported for value \'undefined\'');
  }
  return values as Value[];
}

function toMeta(rs: ResultSet): D1Meta {
  return {
    changes: rs.rowsAffected,
    last_row_id: Number(rs.lastInsertRowid ?? 0),
    // Turso のクライアントは行数を返さない。D1 の型を満たすための 0。
    rows_read: 0,
    rows_written: 0,
    duration: 0,
    changed_db: rs.rowsAffected > 0,
    size_after: 0,
  };
}

/** libSQL の行 (列名でも番号でも引ける特殊な配列) を、D1 と同じただのオブジェクトにする。 */
function toObjects<T>(rs: ResultSet): T[] {
  return rs.rows.map((row) => {
    const o: Record<string, unknown> = {};
    rs.columns.forEach((c, i) => {
      o[c] = row[i];
    });
    return o as T;
  });
}

function toResult<T>(rs: ResultSet): D1Result<T> {
  return { success: true, results: toObjects<T>(rs), meta: toMeta(rs) };
}

export class TursoPreparedStatement {
  constructor(
    private readonly client: Client,
    readonly sql: string,
    readonly values: Value[] = [],
  ) {}

  /** D1 と同じく、元の文は変えず新しい文を返す。 */
  bind(...values: unknown[]): TursoPreparedStatement {
    return new TursoPreparedStatement(this.client, this.sql, checkValues(values));
  }

  /** `batch()` が束ねるための形。 */
  toStatement(): InStatement {
    return { sql: this.sql, args: this.values };
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const rs = await this.client.execute(this.toStatement());
    if (rs.rows.length === 0) return null;
    if (colName === undefined) return toObjects<T>(rs)[0];
    const i = rs.columns.indexOf(colName);
    if (i < 0) throw new Error(`D1_ERROR: no such column: ${colName}`);
    return rs.rows[0][i] as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return toResult<T>(await this.client.execute(this.toStatement()));
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return toResult<T>(await this.client.execute(this.toStatement()));
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<unknown> {
    const rs = await this.client.execute(this.toStatement());
    const rows = rs.rows.map((r) => Array.from({ length: rs.columns.length }, (_, i) => r[i])) as T[];
    return options?.columnNames ? [rs.columns, ...rows] : rows;
  }
}

export class TursoD1Database {
  constructor(private readonly client: Client) {}

  prepare(query: string): TursoPreparedStatement {
    return new TursoPreparedStatement(this.client, query);
  }

  /** 1 トランザクション。D1 の batch と同じ約束。 */
  async batch<T = unknown>(statements: TursoPreparedStatement[]): Promise<D1Result<T>[]> {
    if (statements.length === 0) return [];
    const rs = await this.client.batch(
      statements.map((s) => s.toStatement()),
      'write',
    );
    return rs.map((r) => toResult<T>(r));
  }

  /** 複数文を順に流す。マイグレーション用 (アプリ本体は使わない)。 */
  async exec(query: string): Promise<{ count: number; duration: number }> {
    await this.client.executeMultiple(query);
    return { count: query.split(';').filter((s) => s.trim()).length, duration: 0 };
  }
}

/** `createD1Repository()` に渡せる形にする。 */
export function createTursoD1(client: Client): D1Database {
  return new TursoD1Database(client) as unknown as D1Database;
}
