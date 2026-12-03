#!/usr/bin/env node
/**
 * chars.auto_text / kaos.auto_person と、それぞれの auto_x1..auto_y2 を
 * activity から遡って埋め戻す。
 *
 * migration 0006 / 0007 は provenance = 'auto' | 'imported' の行しか埋められない。現在値が
 * そのまま機械の値だからで、**既に人が直した行 (fixed / rejected) は現在値が人の値**
 * なので、モデルが何と読んだか・誰の花押だと言ったかは activity.before_json にしか
 * 残っていない。
 *
 * activity の編集記録を古い順にたどり、**その注記に対する最初の 1 件**の before_json を
 * 取れば、人が触る直前の状態 = モデルの出力が復元できる。
 *   文字: char.edit / char.move
 *   花押: kao.edit / kao.reject   ← 却下も「人が初めて触った」記録なので同じ扱い
 *
 * **これは履歴がまだ全部残っているうちにしか実行できない。** activity には刈り込みの
 * 仕組みが無く無制限に増えるので、いずれ「重いから古い履歴を消そう」となる。
 * その前に chars / kaos 側へ移しておくのがこのスクリプトの目的 (docs/DATA_MODEL.md)。
 *
 * **文字と花押を 1 本のスクリプトにまとめてあるのは、規則も走らせる時機も同じだから。**
 * 復元の規則 (最初の編集の before_json を採る / 既に人の値だったら諦める / 矩形は動いた
 * 時だけ入れる) は表が違っても同一で、実行できる時機も「履歴が揃っているうち」の一度きり。
 * 分けると「片方だけ流した」が起こり、しかも**後から気付けない** (履歴を刈った後では
 * もう埋められない)。表ごとの差は下の TABLES に閉じ込めてある。
 *
 * 冪等。UPDATE には `auto_* IS NULL` の条件が付いているので、二度流しても
 * 一度目に入った値は動かない。埋められなかった行は何度流しても埋められないまま。
 *
 * 使い方 (zsh):
 *   node scripts/backfill_machine_origin.mjs --local --dry-run
 *   node scripts/backfill_machine_origin.mjs --local
 *   node scripts/backfill_machine_origin.mjs --remote --dry-run
 *   node scripts/backfill_machine_origin.mjs --remote
 *   node scripts/backfill_machine_origin.mjs --sqlite /path/to/db.sqlite   # 検証用
 *
 * 既定では文字と花押の両方を見る。片方だけにするなら --chars / --kaos を付ける。
 *
 * --local / --remote は web/ の wrangler 設定を使って `wrangler d1 execute` を呼ぶ。
 * --sqlite は SQLite ファイルを直接開く (このスクリプト自身の検証と、
 * 手元に落としたバックアップに対して先に試すため)。
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = fileURLToPath(new URL('../web/', import.meta.url));
const DB_NAME = 'shiryo-studio';

/** 人が触る前の状態とみなせる provenance。ここ以外なら機械の出力ではない。 */
const MACHINE = new Set(['auto', 'imported']);

/** 1 回の wrangler 実行に詰める UPDATE の本数。SQL 文が長くなりすぎないように刻む。 */
const BATCH = 400;

/**
 * 表ごとの差はここだけ。**復元の規則そのものは共有する** (planBackfill)。
 *
 *   table     埋め戻す表
 *   autoCol   機械の値を入れる列 (これが NULL の行だけが対象 = 冪等性の鍵)
 *   valueCol  人の最終値が入っている列
 *   beforeKey activity.before_json のどのキーが「人が触る直前の値」か
 *   kinds     人が初めて触った記録として数える activity.kind
 */
export const TABLES = [
  {
    key: 'chars',
    table: 'chars',
    autoCol: 'auto_text',
    valueCol: 'text',
    beforeKey: 't',
    kinds: ['char.edit', 'char.move'],
    label: '文字',
    valueLabel: '読み',
  },
  {
    key: 'kaos',
    table: 'kaos',
    autoCol: 'auto_person',
    valueCol: 'person',
    beforeKey: 'p',
    // kao.reject (草名・影字の却下) も「人が初めて触った」記録。**却下でも機械の値は残す**
    // 設計なので、ここで拾わないとハードネガティブから対が抜け落ちる。
    kinds: ['kao.edit', 'kao.reject'],
    label: '花押',
    valueLabel: '人物名',
  },
];

// --- 復元の規則 (ここが本体。I/O から独立させてある) -------------------------

/**
 * 埋め戻す値を決める。
 *
 * @param rows       auto_* が NULL の行 ({id, x1..y2, value})
 * @param firstEdits 注記 id → その注記への**最初の**編集の before_json
 * @param spec       TABLES の 1 要素 (どの表の、どのキーを読むか)
 * @returns {{updates: Array, skipped: Object}}
 */
export function planBackfill(rows, firstEdits, spec) {
  const updates = [];
  const skipped = { 履歴なし: 0, 人手由来: 0, 壊れた履歴: 0 };

  for (const c of rows) {
    const raw = firstEdits.get(c.id);
    if (raw == null) {
      // 人が手で足した注記 (char.add / kao.add しか無い) か、そもそも編集されていない行。
      // 前者には機械の出力が存在しないので、埋めないのが正しい。
      skipped.履歴なし++;
      continue;
    }
    let before;
    try {
      before = JSON.parse(raw);
    } catch {
      skipped.壊れた履歴++;
      continue;
    }
    // before.st は「その編集の直前の provenance」。fixed / rejected なら、その時点で
    // 既に人の値だったということなので、この履歴からは機械の出力を取れない。
    // st を持たない古い形式は機械由来として扱う (取りこぼす方が損が大きい)。
    if (before.st !== undefined && !MACHINE.has(before.st)) {
      skipped.人手由来++;
      continue;
    }

    const v = before[spec.beforeKey];
    const autoValue = typeof v === 'string' ? v : '';
    const b = Array.isArray(before.b) && before.b.length === 4 ? before.b.map(Number) : null;
    // 矩形は**動かされている時だけ**入れる。動いていなければ現在値がそのまま機械の値で、
    // 二重に持つ意味がない (migration 0006 / 0007 と同じ約束)。
    const moved = b && (b[0] !== c.x1 || b[1] !== c.y1 || b[2] !== c.x2 || b[3] !== c.y2);
    updates.push({ id: c.id, autoValue, autoB: moved ? b : null });
  }
  return { updates, skipped };
}

/** UPDATE 1 本。`auto_* IS NULL` が冪等性を SQL 側でも担保する。 */
function updateSql(u, spec) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const cols = [`${spec.autoCol} = ${q(u.autoValue)}`];
  if (u.autoB) {
    const [x1, y1, x2, y2] = u.autoB.map((n) => Math.round(n));
    cols.push(`auto_x1 = ${x1}`, `auto_y1 = ${y1}`, `auto_x2 = ${x2}`, `auto_y2 = ${y2}`);
  }
  return `UPDATE ${spec.table} SET ${cols.join(', ')} WHERE id = ${q(u.id)} AND ${spec.autoCol} IS NULL;`;
}

// --- DB との口 ---------------------------------------------------------------

/** SQLite ファイルを直接開く口 (--sqlite)。 */
async function sqliteBackend(path) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  return {
    label: path,
    query: (sql) => db.prepare(sql).all().map((r) => ({ ...r })),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
}

/** wrangler 経由の口 (--local / --remote)。 */
function wranglerBackend(where) {
  const run = (args) =>
    execFileSync('npx', ['wrangler', 'd1', 'execute', DB_NAME, where, ...args], {
      cwd: WEB_DIR,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    });
  return {
    label: `wrangler ${where}`,
    query: (sql) => {
      const out = run(['--json', '--command', sql]);
      // --json は [{results, success, meta}, ...] を返す。先頭の文の結果だけ使う。
      const start = out.indexOf('[');
      return JSON.parse(out.slice(start))[0].results ?? [];
    },
    exec: (sql) => {
      const dir = mkdtempSync(join(tmpdir(), 'kuzushiji-backfill-'));
      const file = join(dir, 'backfill.sql');
      try {
        writeFileSync(file, sql, 'utf8');
        run(['--file', file, '--yes']);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    close: () => {},
  };
}

// --- 実行 --------------------------------------------------------------------

/** 表 1 つ分の埋め戻し。戻り値は書き込んだ件数。 */
function backfillTable(db, spec, dryRun) {
  // 埋め戻しの対象は auto_* が NULL の行だけ。既に入っている行には触らない (冪等)。
  const rows = db.query(
    `SELECT id, x1, y1, x2, y2, ${spec.valueCol} AS value FROM ${spec.table} WHERE ${spec.autoCol} IS NULL`,
  );
  if (!rows.length) {
    console.log(`[${db.label}] ${spec.label}: 埋め戻す行はありません (${spec.autoCol} IS NULL が 0 件)`);
    return 0;
  }

  // 編集記録を**古い順**に読み、注記ごとに最初の 1 件だけ拾う。
  // activity は追記のみなので id の昇順がそのまま時系列 (docs/DATA_MODEL.md)。
  const kinds = spec.kinds.map((k) => `'${k}'`).join(',');
  const acts = db.query(
    `SELECT ref_id, before_json FROM activity
      WHERE kind IN (${kinds}) AND ref_id IS NOT NULL AND before_json IS NOT NULL
      ORDER BY id ASC`,
  );
  const firstEdits = new Map();
  for (const a of acts) if (!firstEdits.has(a.ref_id)) firstEdits.set(a.ref_id, a.before_json);

  const { updates, skipped } = planBackfill(rows, firstEdits, spec);

  // 「モデルの出力 ≠ 人の最終値」= 再学習で最も効く対。件数だけ出しておく
  const valueOf = new Map(rows.map((c) => [c.id, c.value]));
  const corrected = updates.filter((u) => u.autoValue !== valueOf.get(u.id));
  console.log(`[${db.label}] ${spec.label}: ${spec.autoCol} が空の行 ${rows.length} 件`);
  console.log(`  埋め戻せる              : ${updates.length} 件`);
  console.log(`    うち${spec.valueLabel}が直った対 : ${corrected.length} 件`);
  console.log(`    うち矩形も復元        : ${updates.filter((u) => u.autoB).length} 件`);
  console.log(`  埋め戻せない            : ${JSON.stringify(skipped, null, 0)}`);

  if (dryRun) {
    console.log('  → --dry-run のため書き込みません');
    for (const u of updates.slice(0, 5)) console.log(`    ${updateSql(u, spec)}`);
    if (updates.length > 5) console.log(`    … 他 ${updates.length - 5} 件`);
    return 0;
  }
  if (!updates.length) return 0;

  for (let i = 0; i < updates.length; i += BATCH) {
    const sql = updates
      .slice(i, i + BATCH)
      .map((u) => updateSql(u, spec))
      .join('\n');
    db.exec(sql);
    console.log(`  書き込み ${Math.min(i + BATCH, updates.length)} / ${updates.length}`);
  }
  const left = db.query(`SELECT COUNT(*) AS n FROM ${spec.table} WHERE ${spec.autoCol} IS NULL`)[0].n;
  console.log(`  ${spec.label} 完了。残り ${spec.autoCol} IS NULL: ${left} 件 (履歴から復元できない行)`);
  return updates.length;
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const sqlitePath = argv.includes('--sqlite') ? argv[argv.indexOf('--sqlite') + 1] : null;
  const remote = argv.includes('--remote');
  const local = argv.includes('--local');

  if (!sqlitePath && !remote && !local) {
    console.error('--local / --remote / --sqlite <path> のどれかを指定してください');
    return 2;
  }

  // 既定は両方。片方だけ流したい時のために絞り込みも用意してあるが、**普段は両方流すこと**。
  // 履歴が揃っているうちにしかできない操作なので、片方だけ流して忘れるのがいちばん困る。
  const only = TABLES.filter((s) => argv.includes(`--${s.key}`));
  const specs = only.length ? only : TABLES;

  const db = sqlitePath
    ? await sqliteBackend(sqlitePath)
    : wranglerBackend(remote ? '--remote' : '--local');

  try {
    for (const spec of specs) backfillTable(db, spec, dryRun);
    return 0;
  } finally {
    db.close();
  }
}

// import された時 (テスト) は実行しない。
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.exit(await main(process.argv.slice(2)));
}
