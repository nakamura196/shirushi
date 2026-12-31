/**
 * Who has looked at which canvas (canvas_views, migration 0041).
 * One row per canvas and person: a repeated visit updates `last_at` and `n`.
 */

import type { D1Database } from '@cloudflare/workers-types';

import type { CanvasView, ViewsRepo } from '../types';
import { now, publicNameSql } from './shared';

export function createViewsRepo(db: D1Database): ViewsRepo {
  async function recordCanvasView(projectId: string, canvasId: string, userId: string): Promise<void> {
    const t = now();
    await db
      .prepare(
        `INSERT INTO canvas_views (project_id, canvas_id, user_id, first_at, last_at, n) VALUES (?, ?, ?, ?, ?, 1)
         ON CONFLICT (project_id, canvas_id, user_id) DO UPDATE SET last_at = excluded.last_at, n = n + 1`,
      )
      .bind(projectId, canvasId, userId, t, t)
      .run();
  }

  async function listCanvasViews(projectId: string, limit: number, offset: number): Promise<CanvasView[]> {
    const { results } = await db
      .prepare(
        `SELECT v.*, c.label AS canvas_label, ${publicNameSql('u')} AS user_name
           FROM canvas_views v
           JOIN canvases c ON c.id = v.canvas_id
           LEFT JOIN users u ON u.id = v.user_id
          WHERE v.project_id = ?
          ORDER BY v.canvas_id, v.user_id
          LIMIT ? OFFSET ?`,
      )
      .bind(projectId, limit, offset)
      .all();
    return (results as any[]).map((r) => ({
      canvasId: r.canvas_id,
      canvasLabel: r.canvas_label,
      userId: r.user_id,
      userName: r.user_name ?? '',
      firstAt: r.first_at,
      lastAt: r.last_at,
      n: r.n,
    }));
  }

  return { recordCanvasView, listCanvasViews };
}
