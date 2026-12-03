/**
 * 破壊的操作の直前スナップショット (docs/COLLABORATION.md §1.2)。
 *
 * `activity` は 1 件ずつの追記なので、1 文字の巻き戻しはそれで足りる。
 * ここが受け持つのは **一撃で大量の注記が消える操作** だけ:
 *   - 再推論 (`replaceMachineChars` が auto の文字を全部差し替える)
 *   - 一括投入 (`bulkInsertAnnotations`)
 *
 * コマ全体の版管理はしない。D1 の行数が跳ねるし、1 文字ずつ直す編集と相性が悪い。
 *
 * ## D1 の実際の上限に合わせてある
 *
 * https://developers.cloudflare.com/d1/platform/limits/
 *
 * | 上限 | 値 | ここへの影響 |
 * |---|---|---|
 * | bound parameters / query | **100** | 1 文に詰められる行数を決める (19 列 → 5 行) |
 * | string / row size | 2 MB | `chars_json` の上限 |
 * | queries / Worker 呼び出し | 1000 | 復元 1 回の文数の天井 |
 * | SQL statement length | 100 KB | 複数行 INSERT の長さ |
 *
 * **`batch()` は 1 トランザクションだが、複数の batch に分けるとその保証が消える。**
 * 復元は「全部消してから入れ直す」なので、途中で失敗すると注記が消えたまま残る。
 * したがって復元は必ず 1 batch で終わらせ、そこに収まらない量は最初から控えない。
 */

import type { D1Database } from '@cloudflare/workers-types';

import {
  packChar,
  packKao,
  unpackChar,
  unpackKao,
  type PackedChar,
  type PackedKao,
} from '@/domain/snapshot';
import { serializeCharAttrs } from '@/domain/charAttrs';
import type { CanvasSnapshot, SnapshotRepo } from '../types';
import { CANVAS_TALLY_SET, canvasTallyStatements } from './kouiTally';

const now = (): string => new Date().toISOString();
const uid = (): string => crypto.randomUUID();

/**
 * chars は `attrs` (migration 0021)、kaos は `attrs` (migration 0026) を足して、どちらも 20 列
 * (20 × 5 = 100 ≤ 100、D1 のバインド変数上限ちょうど)。**chars / kaos にもう 1 列足す時は
 * 4 行へ下げること。**
 *
 * `auto_*` の 5 列を足した時に 7 行 → 5 行へ下げた。**列を足したのにここを
 * 下げ忘れると 133 個になり、控えは取れるのに戻せない**という、いちばん
 * 気付きにくい壊れ方をする (素の SQLite では通ってしまう)。
 * `snapshot.test.ts` が実際の bind 数を数えて止めている。
 */
const ROWS_PER_STMT = 5;

/**
 * 控えを取る上限 (chars + kaos の合計行数)。
 *
 * 復元 1 回の文数は `2 + ceil(chars / 5) + ceil(kaos / 5) + 1`。3000 行で約 604 文になり、
 * Worker 1 呼び出しの 1000 クエリに収まる。ここを上げると復元が
 * 上限に当たって**失敗するようになる**ので、上げる時は必ず一緒に計算し直すこと。
 */
const MAX_ROWS = 3000;

/** 1 列の値の上限は 2 MB。JSON 側も余裕を持って抑えておく。 */
const MAX_JSON_BYTES = 1_500_000;

/**
 * 1 コマあたりに残す控えの数。これを超えた古いものは控えを取るたびに刈る。
 *
 * **日数では刈らない。** 「30 日より古い控えを消す」は一見もっともらしいが、
 * 1 年触っていないコマの控えは 1 枚きりで、それがそのまま「唯一の戻り先」になる。
 * 時間で消すと、いちばん戻したくなる場面 (久しぶりに開いて誤って再推論した) で
 * 戻れなくなる。件数で刈れば、控えが増えるのは触っているコマだけなので、
 * 放置されたコマの戻り先は消えない。
 *
 * 5 枚あれば「間違えた推論を数回試した後に元へ戻す」には足りる。
 */
const KEEP_PER_CANVAS = 5;

// 詰め方 (位置固定の配列) は domain/snapshot.ts にあり、snapshot.test.ts が往復を固定している。
// ここで生の添字を触らないのが要点 — 列を 1 つずらしても型では気づけないため。
const packChars = (rows: any[]): PackedChar[] => rows.map(packChar);
const packKaos = (rows: any[]): PackedKao[] => rows.map(packKao);

const toSnapshot = (r: any): CanvasSnapshot => ({
  id: r.id,
  canvasId: r.canvas_id,
  projectId: r.project_id,
  kind: r.kind,
  nChars: r.n_chars,
  nKaos: r.n_kaos,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

// 末尾の auto_* が「モデルの出力」で、再学習で効くのは人の最終値との対。
// 控えが落とすと復元した瞬間に教師データが消えるので、必ず一緒に運ぶ (docs/TODO.md J)。
const CHAR_COLS = `(id, canvas_id, project_id, x1, y1, x2, y2, text, det_score, rec_score,
                    reading_order, provenance, updated_by, updated_at,
                    auto_text, auto_x1, auto_y1, auto_x2, auto_y2, attrs)`;
const KAO_COLS = `(id, canvas_id, project_id, x1, y1, x2, y2, person, person_id, det_score,
                   provenance, note, updated_by, updated_at,
                   auto_person, auto_x1, auto_y1, auto_x2, auto_y2, attrs)`;
/** 20 列 (KAO_COLS)。kaos も attrs (migration 0026) の分が 1 つ多い。数が合わないと INSERT が即座に壊れる。 */
const KAO_PLACEHOLDERS = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
/** 20 列 (CHAR_COLS)。chars は attrs (migration 0021) の分が 1 つ多い。 */
const CHAR_PLACEHOLDERS = '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';

export function createSnapshotRepo(db: D1Database): SnapshotRepo {
  return {
    async takeSnapshot(canvasId, kind, userId) {
      const canvas = await db
        .prepare('SELECT project_id FROM canvases WHERE id = ?')
        .bind(canvasId)
        .first<{ project_id: string }>();
      if (!canvas) return null;

      const [charRes, kaoRes] = await Promise.all([
        db.prepare('SELECT * FROM chars WHERE canvas_id = ? ORDER BY reading_order').bind(canvasId).all(),
        db.prepare('SELECT * FROM kaos WHERE canvas_id = ?').bind(canvasId).all(),
      ]);

      const chars = packChars(charRes.results as any[]);
      const kaos = packKaos(kaoRes.results as any[]);

      // **空のコマも控える。** 「空に戻す」は「取り込み・自動検出を取り消す」そのもので、
      // CLI の一括取り込みは新しいコマ (= 空) に入れるのがふつう。以前は空なら控えを
      // 取らず、取り込みを間違えても戻せなかった。控えは 1 行で済む (chars_json = "[]")。

      // **戻せない量なら最初から控えない。**
      // 部分的な控えは、復元時に残りを消すので無い方が安全。
      if (chars.length + kaos.length > MAX_ROWS) return null;

      const charsJson = JSON.stringify(chars);
      const kaosJson = JSON.stringify(kaos);
      if (charsJson.length + kaosJson.length > MAX_JSON_BYTES) return null;

      const id = uid();
      const t = now();
      // 追加と掃除を 1 batch (= 1 トランザクション) で済ませる。
      // 別々に流すと、掃除だけ通って追加が落ちた時に古い控えまで失う。
      await db.batch([
        db
          .prepare(
            `INSERT INTO canvas_snapshots
               (id, canvas_id, project_id, kind, chars_json, kaos_json, n_chars, n_kaos, created_by, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(id, canvasId, canvas.project_id, kind, charsJson, kaosJson, chars.length, kaos.length, userId, t),
        // 新しい KEEP_PER_CANVAS 枚だけ残す。並びは listSnapshots と同じ基準に揃える
        // (created_at だけだと同じミリ秒の 2 枚で「どちらが新しいか」が決まらない)。
        db
          .prepare(
            `DELETE FROM canvas_snapshots
              WHERE canvas_id = ?1
                AND id NOT IN (
                  SELECT id FROM canvas_snapshots WHERE canvas_id = ?1
                   ORDER BY created_at DESC, rowid DESC LIMIT ?2
                )`,
          )
          .bind(canvasId, KEEP_PER_CANVAS),
      ]);

      return {
        id,
        canvasId,
        projectId: canvas.project_id,
        kind,
        nChars: chars.length,
        nKaos: kaos.length,
        createdBy: userId,
        createdAt: t,
      };
    },

    async listSnapshots(canvasId, limit) {
      const { results } = await db
        .prepare(
          // created_at だけで並べると、**同じミリ秒に取れた 2 枚の順序が不定**になる。
          // 復元は「直前の控え」を選ぶ操作なので、そこが揺れると別の時点に戻してしまう。
          // rowid は挿入順に増えるので、同時刻の決着に使う。
          `SELECT id, canvas_id, project_id, kind, n_chars, n_kaos, created_by, created_at
             FROM canvas_snapshots WHERE canvas_id = ?
            ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .bind(canvasId, limit)
        .all();
      return (results as any[]).map(toSnapshot);
    },

    async restoreSnapshot(snapshotId, userId) {
      const row = await db
        .prepare('SELECT * FROM canvas_snapshots WHERE id = ?')
        .bind(snapshotId)
        .first<any>();
      if (!row) return null;

      const chars = JSON.parse(row.chars_json) as PackedChar[];
      const kaos = JSON.parse(row.kaos_json) as PackedKao[];
      const t = now();

      // 復元は「その時点に戻す」なので、現在の注記は provenance を問わず全部捨てる。
      // fixed を残すと、控えの時点にあった fixed と二重になる。
      const stmts = [
        db.prepare('DELETE FROM chars WHERE canvas_id = ?').bind(row.canvas_id),
        db.prepare('DELETE FROM kaos WHERE canvas_id = ?').bind(row.canvas_id),
      ];

      for (let i = 0; i < chars.length; i += ROWS_PER_STMT) {
        const slice = chars.slice(i, i + ROWS_PER_STMT);
        const binds: unknown[] = [];
        for (const packed of slice) {
          const c = unpackChar(packed);
          // 並びは CHAR_COLS の通り。名前で置くので、列を足す時もここだけ見ればよい。
          binds.push(
            uid(), row.canvas_id, row.project_id,
            c.x1, c.y1, c.x2, c.y2,
            c.text, c.detScore, c.recScore, c.readingOrder, c.provenance,
            userId, t,
            c.autoText, c.autoX1, c.autoY1, c.autoX2, c.autoY2,
            serializeCharAttrs(c.attrs),
          );
        }
        stmts.push(
          db
            .prepare(`INSERT INTO chars ${CHAR_COLS} VALUES ${slice.map(() => CHAR_PLACEHOLDERS).join(',')}`)
            .bind(...binds),
        );
      }

      for (let i = 0; i < kaos.length; i += ROWS_PER_STMT) {
        const slice = kaos.slice(i, i + ROWS_PER_STMT);
        const binds: unknown[] = [];
        for (const packed of slice) {
          const k = unpackKao(packed);
          // 並びは KAO_COLS の通り。
          binds.push(
            uid(), row.canvas_id, row.project_id,
            k.x1, k.y1, k.x2, k.y2,
            k.person, k.personId, k.detScore, k.provenance, k.note,
            userId, t,
            k.autoPerson, k.autoX1, k.autoY1, k.autoX2, k.autoY2,
            serializeCharAttrs(k.attrs),
          );
        }
        stmts.push(
          db
            .prepare(`INSERT INTO kaos ${KAO_COLS} VALUES ${slice.map(() => KAO_PLACEHOLDERS).join(',')}`)
            .bind(...binds),
        );
      }

      // 段階の追随は注記の書き込みと同じ規則にする (d1/annotations.ts の countStatements)。
      // **復元はコマの中身を丸ごと入れ替える**ので、承認済みなら承認を外す。
      // ここだけ残すと「承認済みなのに中身は 30 分前の別物」が作れてしまう。
      // 確認の依頼 (needs_review) は注記の書き込みと同じく残す。
      stmts.push(
        db
          .prepare(
            `UPDATE canvases
                SET n_chars = ?, n_kaos = ?,${CANVAS_TALLY_SET}, revision = revision + 1,
                    status = CASE WHEN status IN ('untouched', 'approved')
                                  THEN 'in_progress' ELSE status END,
                    reviewed_by = CASE WHEN status = 'approved' THEN NULL ELSE reviewed_by END,
                    reviewed_at = CASE WHEN status = 'approved' THEN NULL ELSE reviewed_at END,
                    updated_at = ?, updated_by = ?
              WHERE id = ?`,
          )
          .bind(chars.length, kaos.length, row.canvas_id, row.canvas_id, t, userId, row.canvas_id),
      );
      // 校異の進み具合 (migrations/0030)。中身を入れ替えたので、このコマの分を数え直す。
      stmts.push(...canvasTallyStatements(db, row.canvas_id));

      // 1 batch = 1 トランザクション。分割しないのが要点 (先頭の DELETE だけ通って
      // INSERT が落ちる、という壊れ方を作らないため)。MAX_ROWS がこの文数を保証する。
      await db.batch(stmts);
      return { chars: chars.length, kaos: kaos.length };
    },
  };
}
