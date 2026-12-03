/**
 * test double 自身のテスト。
 *
 * **ここが緑でないと、他の storage のテストは意味を失う。**
 * この harness の値打ちは「D1 で落ちるものをここで落とす」ことだけにあるので、
 * 上限の再現が壊れていないかを最初に確かめる。
 */

import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { D1_MAX_BOUND_PARAMS, countBoundParameters, createFakeD1 } from './d1-fake';
import { applyMigrations, createTestRepo } from './harness';

describe('countBoundParameters', () => {
  it('? は「これまでの最大 + 1」、?NNN はその番号 (SQLite と同じ数え方)', () => {
    expect(countBoundParameters('SELECT ?, ?, ?')).toBe(3);
    // ?1 を 2 回使っても変数は 3 個。個数ではなく最大の番号で決まる
    expect(countBoundParameters('SELECT ?1, ?2, ?3, ?1')).toBe(3);
    expect(countBoundParameters('SELECT * FROM t WHERE a = ?')).toBe(1);
  });

  it('文字列リテラルとコメントの中の ? は数えない', () => {
    expect(countBoundParameters("SELECT '?' , ?")).toBe(1);
    expect(countBoundParameters('SELECT ? -- ????\n, ?')).toBe(2);
    expect(countBoundParameters('SELECT ? /* ?? */, ?')).toBe(2);
    expect(countBoundParameters(`SELECT "col?", ?`)).toBe(1);
  });

  it('名前付き変数は同じ名前なら 1 個', () => {
    expect(countBoundParameters('SELECT :a, :b, :a')).toBe(2);
  });
});

describe('D1 の上限', () => {
  const dbs: ReturnType<typeof createFakeD1>[] = [];
  const fresh = () => {
    const db = createFakeD1();
    dbs.push(db);
    return db;
  };
  afterEach(() => {
    for (const db of dbs.splice(0)) db.close();
  });

  it('バインド変数が 100 個を超えたら too many SQL variables で落ちる', async () => {
    const db = fresh();
    await db.exec('CREATE TABLE t (a TEXT)');

    const ok = `INSERT INTO t (a) VALUES ${Array.from({ length: 100 }, () => '(?)').join(',')}`;
    await expect(db.prepare(ok).bind(...Array.from({ length: 100 }, (_, i) => `${i}`)).run())
      .resolves.toBeTruthy();

    // 101 個目でちょうど落ちる。これが再現できないと harness を作った意味が無い
    const ng = `INSERT INTO t (a) VALUES ${Array.from({ length: 101 }, () => '(?)').join(',')}`;
    await expect(
      db.prepare(ng).bind(...Array.from({ length: 101 }, (_, i) => `${i}`)).run(),
    ).rejects.toThrow(/too many SQL variables/);
  });

  it('上限は 100 (この値が変わったら D1 の制限そのものが変わったということ)', () => {
    expect(D1_MAX_BOUND_PARAMS).toBe(100);
  });

  it('バインドする値の個数が ? の個数と違えば拒否する (スライスのずれを拾う)', async () => {
    const db = fresh();
    await db.exec('CREATE TABLE t (a TEXT, b TEXT)');
    await expect(db.prepare('INSERT INTO t (a,b) VALUES (?,?)').bind('x').run()).rejects.toThrow(
      /Wrong number of parameter bindings/,
    );
  });

  it('undefined は拒否し、真偽値は 1 / 0 にする (D1 と同じ)', async () => {
    const db = fresh();
    await db.exec('CREATE TABLE t (a)');
    await expect(db.prepare('INSERT INTO t (a) VALUES (?)').bind(undefined).run()).rejects.toThrow(
      /D1_TYPE_ERROR/,
    );
    await db.prepare('INSERT INTO t (a) VALUES (?)').bind(true).run();
    expect(await db.prepare('SELECT a FROM t').first<number>('a')).toBe(1);
  });

  it('2 MB を超える文字列は受け取らない (一括投入を刻む根拠)', async () => {
    const db = fresh();
    await db.exec('CREATE TABLE t (a TEXT)');
    await expect(
      db.prepare('INSERT INTO t (a) VALUES (?)').bind('あ'.repeat(700_000)).run(),
    ).rejects.toThrow(/string too large/);
  });
});

describe('batch', () => {
  it('1 トランザクション: 途中で落ちたら手前の書き込みも戻る', async () => {
    const db = createFakeD1();
    await db.exec('CREATE TABLE t (a TEXT PRIMARY KEY)');
    await db.prepare('INSERT INTO t (a) VALUES (?)').bind('keep').run();

    await expect(
      db.batch([
        db.prepare('DELETE FROM t'),
        // 一意制約に触れて落ちる文
        db.prepare('INSERT INTO t (a) VALUES (?),(?)').bind('x', 'x'),
      ]),
    ).rejects.toThrow();

    // DELETE だけ通って空になっている、という壊れ方をしないこと
    expect(await db.prepare('SELECT COUNT(*) AS n FROM t').first<number>('n')).toBe(1);
    db.close();
  });
});

describe('createTestRepo', () => {
  it('migrations/*.sql を全部流す (テスト側にスキーマを写さない)', () => {
    const { db, close } = createTestRepo();
    const tables = new Set(
      db.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name as string),
    );
    // 0001 のテーブルと、0002 / 0003 で足したものが両方入っていること
    for (const t of ['users', 'projects', 'sources', 'canvases', 'chars', 'kaos', 'activity']) {
      expect(tables.has(t)).toBe(true);
    }
    expect(tables.has('canvas_snapshots')).toBe(true); // 0003
    const cols = db.sqlite.prepare('SELECT * FROM canvases LIMIT 0').columns().map((c) => c.name);
    expect(cols).toContain('reviewed_by'); // 0002
    close();
  });

  it('applyMigrations は 3 本以上を名前順で流す (0004 を足す人が何もしなくても拾われる)', () => {
    const sqlite = new DatabaseSync(':memory:');
    const files = applyMigrations(sqlite);
    expect(files.length).toBeGreaterThanOrEqual(3);
    expect([...files].sort()).toEqual(files);
    sqlite.close();
  });
});
