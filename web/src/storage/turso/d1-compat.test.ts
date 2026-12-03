/**
 * D1 互換層 (Turso) のテスト。
 *
 * 中身は libSQL の in-memory。**本番と同じ migrations を流し、本物の Repository を載せて**
 * 動かすのが要点。互換層の単体テストだけだと「皮は正しいが SQL が通らない」を見逃す。
 * (Turso 版で D1 の 100 変数上限は無いが、上限を守った書き方は `d1/*.test.ts` が見ている。)
 */

import { createClient, type Client } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Repository } from '../types';
import { createD1Repository } from '../d1';
import { makeChars, seedProject } from '../testing/harness';
import { createTursoD1, TursoD1Database } from './d1-compat';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../migrations/', import.meta.url));

let client: Client;
let db: TursoD1Database;

beforeEach(async () => {
  client = createClient({ url: ':memory:' });
  db = new TursoD1Database(client);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await db.exec(readFileSync(MIGRATIONS_DIR + f, 'utf8'));
});
afterEach(() => client.close());

describe('メールの送信回数 (libSQL の上で)', () => {
  it('上限までは true、超えたら false。日が変われば数え直し、前の日の行は消せる', async () => {
    const repo = createD1Repository(createTursoD1(client));
    expect(await repo.takeEmailSendSlot('k', '2026-11-08', 2)).toBe(true);
    expect(await repo.takeEmailSendSlot('k', '2026-11-08', 2)).toBe(true);
    expect(await repo.takeEmailSendSlot('k', '2026-11-08', 2)).toBe(false);
    expect(await repo.takeEmailSendSlot('k', '2026-11-09', 2)).toBe(true);

    await repo.pruneEmailSendCounts('2026-11-09');
    const rows = await client.execute('SELECT day, count FROM email_send_counts');
    expect(rows.rows.map((r) => [r.day, r.count])).toEqual([['2026-11-09', 1]]);
  });
});

describe('D1 の形', () => {
  it('first / all / run が D1 と同じ形で返る', async () => {
    await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)').run();
    const ins = await db.prepare('INSERT INTO t (name) VALUES (?)').bind('あ').run();
    expect(ins.success).toBe(true);
    expect(ins.meta.changes).toBe(1);
    expect(ins.meta.last_row_id).toBe(1);

    expect(await db.prepare('SELECT * FROM t').first()).toEqual({ id: 1, name: 'あ' });
    expect(await db.prepare('SELECT name FROM t').first('name')).toBe('あ');
    expect(await db.prepare('SELECT * FROM t WHERE id = 99').first()).toBeNull();

    const all = await db.prepare('SELECT * FROM t').all();
    expect(all.results).toEqual([{ id: 1, name: 'あ' }]);
    // 行は列名で引けるただのオブジェクト (libSQL の特殊な行ではない)
    expect(Object.keys(all.results[0])).toEqual(['id', 'name']);
  });

  it('raw は配列の配列、columnNames で見出しが付く', async () => {
    await db.exec("CREATE TABLE t (a INTEGER, b TEXT); INSERT INTO t VALUES (1, 'x'), (2, 'y');");
    expect(await db.prepare('SELECT a, b FROM t ORDER BY a').raw()).toEqual([[1, 'x'], [2, 'y']]);
    expect(await db.prepare('SELECT a, b FROM t ORDER BY a').raw({ columnNames: true })).toEqual([
      ['a', 'b'],
      [1, 'x'],
      [2, 'y'],
    ]);
  });

  it('bind は元の文を変えず、undefined は D1 と同じく拒否する', async () => {
    const base = db.prepare('SELECT ? AS v');
    expect(await base.bind(1).first('v')).toBe(1);
    expect(await base.bind(2).first('v')).toBe(2);
    expect(() => base.bind(undefined)).toThrow(/undefined/);
  });

  it('真偽値は 1 / 0 になる', async () => {
    expect(await db.prepare('SELECT ? AS t, ? AS f').bind(true, false).first()).toEqual({ t: 1, f: 0 });
  });

  it('batch は 1 トランザクション。1 つ落ちたら全部戻る', async () => {
    await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    await expect(
      db.batch([
        db.prepare('INSERT INTO t VALUES (1)'),
        db.prepare('INSERT INTO t VALUES (1)'), // 主キー重複
      ]),
    ).rejects.toThrow();
    expect((await db.prepare('SELECT COUNT(*) AS n FROM t').first<{ n: number }>())?.n).toBe(0);

    const rs = await db.batch([db.prepare('INSERT INTO t VALUES (1)'), db.prepare('INSERT INTO t VALUES (2)')]);
    expect(rs.map((r) => r.meta.changes)).toEqual([1, 1]);
    expect(await db.batch([])).toEqual([]);
  });

  it('json_each で一括 INSERT できる (storage/d1 の一括投入の方式)', async () => {
    await db.exec('CREATE TABLE t (a INTEGER, b TEXT)');
    const rows = JSON.stringify(Array.from({ length: 300 }, (_, i) => [i, `s${i}`]));
    await db
      .prepare("INSERT INTO t SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?)")
      .bind(rows)
      .run();
    expect((await db.prepare('SELECT COUNT(*) AS n FROM t').first<{ n: number }>())?.n).toBe(300);
  });
});

describe('本物の Repository を載せる', () => {
  let repo: Repository;
  beforeEach(() => {
    repo = createD1Repository(createTursoD1(client));
  });

  it('利用者・プロジェクト・コマを作り、注記を一括投入して読める', async () => {
    const { canvasId, owner, project } = await seedProject(repo);
    const r = await repo.bulkInsertAnnotations(canvasId, makeChars(1200), [], owner.id);
    expect(r.chars).toBe(1200);
    expect((await repo.listChars(canvasId)).length).toBe(1200);
    expect((await repo.findCanvas(canvasId))?.nChars).toBe(1200);
    expect((await repo.findProject(project.id))?.id).toBe(project.id);
  });

  it('同じ Google アカウントで 2 回ログインしても利用者は 1 人', async () => {
    const a = await repo.upsertGoogleUser({ googleSub: 's1', email: 'a@example.invalid', name: 'A', picture: null });
    const b = await repo.upsertGoogleUser({ googleSub: 's1', email: 'a@example.invalid', name: 'A2', picture: null });
    expect(b.id).toBe(a.id);
  });
});
