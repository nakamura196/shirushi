/**
 * D1 を模したテスト用の実装 (test double)。中身は Node 22+ 標準の `node:sqlite`。
 *
 * ## なぜ「ただの SQLite」ではだめなのか
 *
 * ストレージ層の不具合は、これまで**ブラウザで動かして初めて**見つかっていた。
 * 一括 INSERT が 1 文で 560 個のバインド変数を送っていた件 (40 行 × 14 列) が典型で、
 * 8 文字以上あるコマは必ず落ちていたのに、型検査も素の SQLite も緑のままだった。
 * **D1 固有の上限はローカルの SQLite では再現できない**、これがそのまま穴だった。
 *
 * したがってこの test double の第一の仕事は SQL を通すことではなく、
 * **D1 の上限を再現して、D1 で落ちるものをここで落とすこと**にある。
 * 上限は https://developers.cloudflare.com/d1/platform/limits/ に合わせてある。
 *
 * ## D1 と合わせてある挙動
 *
 *   - バインド変数は 1 クエリ **100 個**まで (超えたら `too many SQL variables`)
 *   - 文字列・行の大きさは **2,000,000 バイト**まで
 *   - SQL 文の長さは **100,000 バイト**まで
 *   - バインドする値の個数が `?` の個数と違えば拒否する
 *   - 真偽値は 1 / 0 になる。`undefined` は拒否される
 *   - `batch()` は 1 トランザクション (どれか落ちたら全部戻す)
 *   - `prepare()` は何も実行せず、`bind()` は**新しい文を返す** (元の文は変わらない)
 *
 * 逆に、意図して合わせていないもの: 実行時間・課金・レプリカ (`withSession`)。
 * ここで測れるのは「D1 の形に収まっているか」だけで、速さではない。
 */

import { DatabaseSync, type StatementSync } from 'node:sqlite';

import type {
  D1Database,
  D1DatabaseSession,
  D1ExecResult,
  D1Meta,
  D1PreparedStatement,
  D1Result,
} from '@cloudflare/workers-types';

/** 1 クエリのバインド変数の上限。**この harness の存在理由**。 */
export const D1_MAX_BOUND_PARAMS = 100;
/** 1 つの文字列 / 行の上限 (バイト)。一括投入を刻む理由がこれ。 */
export const D1_MAX_VALUE_BYTES = 2_000_000;
/** SQL 文そのものの長さの上限 (バイト)。 */
export const D1_MAX_SQL_BYTES = 100_000;

/** 実行した文の記録。「何個のバインド変数を送ったか」をテストから見るために残す。 */
export interface ExecutedQuery {
  sql: string;
  /** 送ったバインド変数の個数 */
  params: number;
}

/**
 * SQL 中のバインド変数の個数を数える (SQLite の `sqlite3_bind_parameter_count` と同じ数え方)。
 *
 * `?` は「これまでの最大 + 1」、`?NNN` はその番号そのもの、`:name` / `@name` / `$name` は
 * 同じ名前なら同じ番号を使い回す。返すのは**最大の番号**で、これが D1 の 100 個制限に当たる値。
 * 文字列リテラル・識別子・コメントの中は数えない (`'?'` を変数と誤認しないため)。
 */
export function countBoundParameters(sql: string): number {
  let max = 0;
  const named = new Map<string, number>();

  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];

    // 文字列リテラルと引用符付き識別子は丸ごと飛ばす
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (i < sql.length) {
        if (sql[i] === c) {
          if (sql[i + 1] === c) i += 2; // '' は escape
          else break;
        } else i++;
      }
      continue;
    }
    if (c === '[') {
      while (i < sql.length && sql[i] !== ']') i++;
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i++;
      continue;
    }

    if (c === '?') {
      let j = i + 1;
      let digits = '';
      while (j < sql.length && sql[j] >= '0' && sql[j] <= '9') digits += sql[j++];
      const index = digits ? Number(digits) : max + 1;
      if (index > max) max = index;
      i = j - 1;
      continue;
    }

    if (c === ':' || c === '@' || c === '$') {
      let j = i + 1;
      let name = '';
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) name += sql[j++];
      if (!name) continue;
      const key = c + name;
      if (!named.has(key)) named.set(key, ++max);
      i = j - 1;
      continue;
    }
  }
  return max;
}

/** node:sqlite に渡せる値 (`SQLInputValue` は型定義から export されていないので置く)。 */
type SqliteValue = null | number | bigint | string | Uint8Array;

/** D1 が受け付ける値だけを通す。真偽値は 1 / 0、`undefined` は拒否。 */
function toSqliteValue(value: unknown, index: number): SqliteValue {
  if (value === null) return null;
  if (typeof value === 'string') {
    // 2 MB を超える文字列は D1 が受け取らない。一括投入を刻む根拠がこれ。
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes > D1_MAX_VALUE_BYTES) {
      throw new Error(
        `D1_ERROR: string too large (parameter ${index + 1}: ${bytes} bytes > ${D1_MAX_VALUE_BYTES})`,
      );
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'bigint') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError(
    `D1_TYPE_ERROR: Type '${typeof value}' not supported for value '${String(value)}' (parameter ${index + 1})`,
  );
}

const emptyMeta = (extra: Partial<D1Meta> = {}): D1Meta & Record<string, unknown> => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: 0,
  last_row_id: 0,
  changed_db: false,
  changes: 0,
  ...extra,
});

interface Executed {
  rows: Record<string, unknown>[];
  changes: number;
  lastRowId: number;
}

/**
 * `prepare()` が返す文。**bind は自分を書き換えず新しい文を返す** (D1 と同じ)。
 * D1 は prepare の時点では何もせず、first / all / run で初めて送るので、
 * 上限に引っかかる文もその時点で落ちる。
 */
class FakeD1PreparedStatement {
  constructor(
    private readonly owner: FakeD1Database,
    private readonly sql: string,
    private readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]): FakeD1PreparedStatement {
    return new FakeD1PreparedStatement(this.owner, this.sql, values);
  }

  /** batch から同期的に呼ぶための入口 (D1 の 1 トランザクションを再現するため)。 */
  execute(): Executed {
    return this.owner.runStatement(this.sql, this.values);
  }

  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first(colName?: string): Promise<unknown> {
    const { rows } = this.execute();
    if (!rows.length) return null;
    const row = rows[0];
    if (colName === undefined) return row;
    if (!(colName in row)) throw new Error(`D1_ERROR: No such column: ${colName}`);
    return row[colName];
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const r = this.execute();
    return {
      results: r.rows as T[],
      success: true,
      meta: emptyMeta({
        changes: r.changes,
        last_row_id: r.lastRowId,
        rows_written: r.changes,
        rows_read: r.rows.length,
        changed_db: r.changes > 0,
      }),
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.run<T>();
  }

  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw(options?: { columnNames?: boolean }): Promise<unknown> {
    const { rows } = this.execute();
    const names = rows.length ? Object.keys(rows[0]) : [];
    const values = rows.map((r) => Object.values(r));
    return options?.columnNames ? [names, ...values] : values;
  }
}

/**
 * D1Database の代役。`implements D1Database` を付けてあるのは、
 * **workers-types の形からずれたら型検査で落とすため** (キャストで黙らせない)。
 */
export class FakeD1Database implements D1Database {
  /** 実行した文の記録。バインド変数の個数を後から検査するために残している。 */
  readonly queries: ExecutedQuery[] = [];

  constructor(readonly sqlite: DatabaseSync) {}

  prepare(query: string): FakeD1PreparedStatement {
    return new FakeD1PreparedStatement(this, query, []);
  }

  /**
   * D1 の batch は **1 トランザクション**。途中で落ちたら全部戻す。
   * ここを「順に流すだけ」にすると、DELETE だけ通って INSERT が落ちる壊れ方を
   * テストで再現できなくなる (storage/d1/snapshot.ts の復元がまさにそれを避けている)。
   */
  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const stmts = statements as unknown as FakeD1PreparedStatement[];
    this.sqlite.exec('BEGIN');
    try {
      const out: D1Result<T>[] = [];
      for (const s of stmts) {
        const r = s.execute();
        out.push({
          results: r.rows as T[],
          success: true,
          meta: emptyMeta({
            changes: r.changes,
            last_row_id: r.lastRowId,
            rows_written: r.changes,
            rows_read: r.rows.length,
            changed_db: r.changes > 0,
          }),
        });
      }
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.sqlite.exec(query);
    const count = query.split(';').filter((s) => s.trim().length > 0).length;
    return { count, duration: 0 };
  }

  /**
   * レプリカの整合性は模していない。ローカルの 1 ファイルなので、
   * セッション経由でも同じ DB を素通しで見せるだけ。
   */
  withSession(): D1DatabaseSession {
    const self = this;
    return {
      prepare: (query: string) => self.prepare(query),
      batch: <T = unknown>(statements: D1PreparedStatement[]) => self.batch<T>(statements),
      getBookmark: () => null,
    } as unknown as D1DatabaseSession;
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error('dump() は D1 の alpha 版専用で、この harness では模していない');
  }

  /** テスト用: これまでに 1 文で送ったバインド変数の最大数。 */
  maxBoundParameters(): number {
    return this.queries.reduce((m, q) => Math.max(m, q.params), 0);
  }

  /** テスト用: 記録を捨てる (準備で流した文を数えたくない時に使う)。 */
  clearQueryLog(): void {
    this.queries.length = 0;
  }

  /**
   * 実際に流すところ。**D1 の上限の検査はここに集約する** —
   * first / all / run / batch のどの入口から来ても同じ関門を通したいため。
   */
  runStatement(sql: string, values: unknown[]): Executed {
    const bytes = Buffer.byteLength(sql, 'utf8');
    if (bytes > D1_MAX_SQL_BYTES) {
      throw new Error(`D1_ERROR: SQL statement too long (${bytes} bytes > ${D1_MAX_SQL_BYTES})`);
    }

    const expected = countBoundParameters(sql);
    if (expected > D1_MAX_BOUND_PARAMS) {
      // D1 が返す文言に合わせてある。テストはこの語で引っかける。
      throw new Error(
        `D1_ERROR: too many SQL variables: SQLITE_ERROR (bound parameters: ${expected} > ${D1_MAX_BOUND_PARAMS})`,
      );
    }
    if (expected !== values.length) {
      throw new Error(
        `D1_ERROR: Wrong number of parameter bindings for SQL query. (expected ${expected}, got ${values.length})`,
      );
    }

    this.queries.push({ sql, params: values.length });

    const bound = values.map(toSqliteValue);
    const stmt: StatementSync = this.sqlite.prepare(sql);
    // 値を返さない文 (INSERT / UPDATE / DELETE) は run で件数を取り、
    // 値を返す文は all で行を取る。node:sqlite は columns() が空かどうかで見分けられる。
    if (stmt.columns().length === 0) {
      const r = stmt.run(...bound);
      return { rows: [], changes: r.changes as number, lastRowId: Number(r.lastInsertRowid) };
    }
    // node:sqlite の行は null プロトタイプなので、素の object に均しておく
    // (D1 は JSON 由来の素の object を返す)。
    const rows = stmt.all(...bound).map((r) => ({ ...r }) as Record<string, unknown>);
    return { rows, changes: 0, lastRowId: 0 };
  }

  close(): void {
    this.sqlite.close();
  }
}

/**
 * 空の (スキーマも無い) D1 代役を作る。ふつうは `createTestRepo()` を使うこと
 * — こちらは harness 自身のテスト用。
 */
export function createFakeD1(): FakeD1Database {
  // 外部キーは D1 と同じく有効のまま。消し忘れの参照をテストで拾えるようにする。
  return new FakeD1Database(new DatabaseSync(':memory:'));
}
