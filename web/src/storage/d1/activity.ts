/**
 * 編集履歴のスライス (`ActivityRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type {
  ActivityEntry,
  NewActivity,
  ActivityRepo,
} from '../types';
import { now, publicNameSql } from './shared';

export function createActivityRepo(db: D1Database): ActivityRepo {
  async function logActivity(projectId: string, userId: string, entries: NewActivity[]): Promise<void> {
    if (!entries.length) return;
    const t = now();
    await db.batch(
      entries.map((e) =>
        db
          .prepare(
            `INSERT INTO activity (project_id, canvas_id, user_id, kind, ref_id, before_json, after_json, at)
             VALUES (?,?,?,?,?,?,?,?)`,
          )
          .bind(
            projectId,
            e.canvasId,
            userId,
            e.kind,
            e.refId ?? null,
            e.before === undefined ? null : JSON.stringify(e.before),
            e.after === undefined ? null : JSON.stringify(e.after),
            t,
          ),
      ),
    );
  }

  async function listActivity(
    projectId: string,
    canvasId: string | null,
    limit: number,
  ): Promise<ActivityEntry[]> {
    const sql = `SELECT a.*, ${publicNameSql('u')} AS user_name
                   FROM activity a LEFT JOIN users u ON u.id = a.user_id
                  WHERE a.project_id = ?${canvasId ? ' AND a.canvas_id = ?' : ''}
                  ORDER BY a.id DESC LIMIT ?`;
    const stmt = canvasId
      ? db.prepare(sql).bind(projectId, canvasId, limit)
      : db.prepare(sql).bind(projectId, limit);
    const { results } = await stmt.all();
    return (results as any[]).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      canvasId: r.canvas_id,
      userId: r.user_id,
      userName: r.user_name,
      kind: r.kind,
      refId: r.ref_id,
      before: r.before_json ? JSON.parse(r.before_json) : null,
      after: r.after_json ? JSON.parse(r.after_json) : null,
      at: r.at,
    }));
  }

  return { logActivity, listActivity };
}
