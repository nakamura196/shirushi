/**
 * 校異の確認の進み具合を、字を書き換えるたびに数え直して控える (migrations/0030、docs/notes/koui-review.md)。
 *
 * 入口を開くたびに字の表 (全帖で約 38 万行) をなめないため。数え直すのは書き換えたコマの分だけで、
 * 索引 idx_chars_canvas でそのコマの行 (数十行) を読むだけで済む。
 *
 * - コマの n_checked / n_changed: どのプロジェクトでも数え直す (n_chars と同じ文なので書き込み行は増えない)。
 * - koui_tally (コマ × 日 × 人): 校異のプロジェクトだけ。そのコマの行を消して入れ直す。
 *   増やす・減らすの差分で持たないのは、他人が直し直すと前の人の分が移る、という今の数え方を
 *   崩さないため (差分では「前は誰の分だったか」を毎回読む必要がある)。
 */
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import { levelCaseSql } from '@/domain/koui-level';

export const CHECKED_SQL = "provenance IN ('fixed', 'rejected')";
export const CHANGED_SQL = "(text <> COALESCE(shown_text, auto_text, text) OR provenance = 'rejected')";

/** コマの 2 つの欄を数え直す SET 句の断片。束縛するのは canvas_id を 2 回。 */
export const CANVAS_TALLY_SET = `
  n_checked = (SELECT COUNT(*) FROM chars WHERE canvas_id = ? AND ${CHECKED_SQL}),
  n_changed = (SELECT COUNT(*) FROM chars WHERE canvas_id = ? AND ${CHECKED_SQL} AND ${CHANGED_SQL})`;

const TALLY_SELECT = `
  SELECT canvas_id, project_id, date(updated_at, '+9 hours'), COALESCE(updated_by, ''),
         COUNT(*), SUM(${CHANGED_SQL}), MAX(updated_at)
    FROM chars`;
const TALLY_GROUP = `GROUP BY canvas_id, date(updated_at, '+9 hours'), COALESCE(updated_by, '')`;
const TALLY_INSERT = 'INSERT INTO koui_tally (canvas_id, project_id, day, user_id, checked, changed, last_at)';

/**
 * Raises koui_level (migrations/0031) to the users' current sums in koui_tally. `scope` picks the users
 * (one canvas, or the whole project). The sum can fall when someone else re-edits rows; the high-water
 * mark never does, and a save that raises nothing writes nothing (the WHERE on the conflict branch).
 */
const levelUpsert = (scope: string) => `
  INSERT INTO koui_level (project_id, user_id, best_checked, best_level, updated_at)
  SELECT s.project_id, s.user_id, s.n, ${levelCaseSql('s.n')}, ?2
    FROM (SELECT t.project_id, t.user_id, SUM(t.checked) AS n
            FROM koui_tally t
           WHERE t.user_id <> '' AND ${scope}
           GROUP BY t.project_id, t.user_id) s
   WHERE 1
  ON CONFLICT (project_id, user_id) DO UPDATE SET
    best_checked = MAX(koui_level.best_checked, excluded.best_checked),
    best_level = MAX(koui_level.best_level, excluded.best_level),
    updated_at = excluded.updated_at
   WHERE excluded.best_checked > koui_level.best_checked OR excluded.best_level > koui_level.best_level`;

/** 1 コマの「日 × 人」の件数を入れ直す。校異でないプロジェクトのコマでは何も書かない。 */
export function canvasTallyStatements(db: D1Database, canvasId: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM koui_tally WHERE canvas_id = ?').bind(canvasId),
    db
      .prepare(
        `${TALLY_INSERT} ${TALLY_SELECT}
          WHERE canvas_id = ?1 AND ${CHECKED_SQL}
            AND EXISTS (SELECT 1 FROM canvases cv JOIN projects p ON p.id = cv.project_id
                         WHERE cv.id = ?1 AND p.workflow = 'koui')
          ${TALLY_GROUP}`,
      )
      .bind(canvasId),
    db
      .prepare(
        levelUpsert(
          `t.project_id = (SELECT project_id FROM canvases WHERE id = ?1)
            AND t.user_id IN (SELECT user_id FROM koui_tally WHERE canvas_id = ?1 AND user_id <> '')`,
        ),
      )
      .bind(canvasId, new Date().toISOString()),
  ];
}

/**
 * プロジェクト全体を数え直す (校異に切り替えたとき)。字を 1 回なめるので、ふだんの表示では使わない。
 */
export function projectTallyStatements(db: D1Database, projectId: string): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE canvases SET
           n_checked = (SELECT COUNT(*) FROM chars WHERE canvas_id = canvases.id AND ${CHECKED_SQL}),
           n_changed = (SELECT COUNT(*) FROM chars WHERE canvas_id = canvases.id AND ${CHECKED_SQL} AND ${CHANGED_SQL})
         WHERE project_id = ?`,
      )
      .bind(projectId),
    db.prepare('DELETE FROM koui_tally WHERE project_id = ?').bind(projectId),
    db
      .prepare(`${TALLY_INSERT} ${TALLY_SELECT} WHERE project_id = ? AND ${CHECKED_SQL} ${TALLY_GROUP}`)
      .bind(projectId),
    db.prepare(levelUpsert('t.project_id = ?1')).bind(projectId, new Date().toISOString()),
  ];
}
