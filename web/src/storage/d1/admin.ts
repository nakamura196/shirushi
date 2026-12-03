/**
 * Site-admin overview queries (/admin). Read only.
 *
 * Counts use one GROUP BY per table, merged in JS, instead of per-project correlated subqueries
 * (the latter would scan each table once per project). Only the last-human-activity lookup is
 * per project, through the same index-backed join the project list uses (LAST_ACTIVITY_JOIN).
 */

import type { D1Database } from '@cloudflare/workers-types';

import type { AdminProjectStats, AdminRepo, AdminUserStats, CanvasStatus, Role, Visibility } from '../types';
import { HUMAN_KIND } from './notifications';
import { LAST_ACTIVITY_COLUMNS, LAST_ACTIVITY_JOIN, toLastActivity } from './projects';

export function createAdminRepo(db: D1Database): AdminRepo {
  const all = async <T>(sql: string, ...binds: unknown[]): Promise<T[]> =>
    ((await db.prepare(sql).bind(...binds).all()).results ?? []) as T[];

  /** `SELECT project_id, COUNT(*) ... GROUP BY project_id` → map. */
  const countBy = async (table: string): Promise<Map<string, number>> => {
    const rows = await all<{ project_id: string; n: number }>(
      `SELECT project_id, COUNT(*) AS n FROM ${table} GROUP BY project_id`,
    );
    return new Map(rows.map((r) => [r.project_id, r.n]));
  };

  async function adminProjectStats(): Promise<AdminProjectStats[]> {
    const [projects, statusRows, chars, kaos, marks, notes, activity, snapshots] = await Promise.all([
      all<any>(
        `SELECT p.id, p.title, p.visibility, p.personal_of, u.name AS owner_name, u.email AS owner_email,
                ${LAST_ACTIVITY_COLUMNS}
           FROM projects p
           LEFT JOIN users u ON u.id = p.owner_id${LAST_ACTIVITY_JOIN}
          ORDER BY p.updated_at DESC`,
      ),
      all<{ project_id: string; status: CanvasStatus; n: number }>(
        `SELECT project_id, status, COUNT(*) AS n FROM canvases GROUP BY project_id, status`,
      ),
      countBy('chars'),
      countBy('kaos'),
      countBy('marks'),
      countBy('notes'),
      countBy('activity'),
      countBy('canvas_snapshots'),
    ]);
    const status = new Map<string, Record<CanvasStatus, number>>();
    for (const r of statusRows) {
      const m = status.get(r.project_id) ?? { untouched: 0, in_progress: 0, needs_review: 0, approved: 0 };
      if (r.status in m) m[r.status] += r.n;
      status.set(r.project_id, m);
    }
    return projects.map((r) => ({
      id: r.id,
      title: r.title,
      visibility: r.visibility as Visibility,
      personalOf: r.personal_of ?? null,
      ownerName: r.owner_name ?? '',
      ownerEmail: r.owner_email ?? '',
      canvasStatus: status.get(r.id) ?? { untouched: 0, in_progress: 0, needs_review: 0, approved: 0 },
      nChars: chars.get(r.id) ?? 0,
      nKaos: kaos.get(r.id) ?? 0,
      nMarks: marks.get(r.id) ?? 0,
      nNotes: notes.get(r.id) ?? 0,
      nActivity: activity.get(r.id) ?? 0,
      nSnapshots: snapshots.get(r.id) ?? 0,
      lastActivity: toLastActivity(r),
    }));
  }

  async function adminUserStats(since: string): Promise<AdminUserStats[]> {
    const [users, owned, members, personal, activity] = await Promise.all([
      all<any>(`SELECT id, name, email, last_seen_at FROM users ORDER BY last_seen_at DESC`),
      all<{ owner_id: string; n: number }>(
        `SELECT owner_id, COUNT(*) AS n FROM projects WHERE personal_of IS NULL GROUP BY owner_id`,
      ),
      all<{ user_id: string; role: Role; n: number }>(
        `SELECT m.user_id, m.role, COUNT(*) AS n
           FROM project_members m JOIN projects p ON p.id = m.project_id
          WHERE p.personal_of IS NULL GROUP BY m.user_id, m.role`,
      ),
      all<{ personal_of: string }>(`SELECT personal_of FROM projects WHERE personal_of IS NOT NULL`),
      all<{ user_id: string; last_at: string; recent: number }>(
        `SELECT user_id, MAX(at) AS last_at, SUM(CASE WHEN at >= ? THEN 1 ELSE 0 END) AS recent
           FROM activity WHERE ${HUMAN_KIND} GROUP BY user_id`,
        since,
      ),
    ]);
    const ownedBy = new Map(owned.map((r) => [r.owner_id, r.n]));
    const roles = new Map<string, Partial<Record<Role, number>>>();
    for (const r of members) roles.set(r.user_id, { ...roles.get(r.user_id), [r.role]: r.n });
    const hasPersonal = new Set(personal.map((r) => r.personal_of));
    const act = new Map(activity.map((r) => [r.user_id, r]));
    return users.map((u) => ({
      id: u.id,
      name: u.name ?? '',
      email: u.email,
      nOwned: ownedBy.get(u.id) ?? 0,
      memberships: roles.get(u.id) ?? {},
      hasPersonalProject: hasPersonal.has(u.id),
      lastSeenAt: u.last_seen_at,
      lastActivityAt: act.get(u.id)?.last_at ?? null,
      recentActivity: act.get(u.id)?.recent ?? 0,
    }));
  }

  async function databaseBytes(): Promise<number | null> {
    try {
      const count = await db.prepare('PRAGMA page_count').first<Record<string, number>>();
      const size = await db.prepare('PRAGMA page_size').first<Record<string, number>>();
      const c = count && Object.values(count)[0];
      const s = size && Object.values(size)[0];
      return typeof c === 'number' && typeof s === 'number' ? c * s : null;
    } catch {
      return null;
    }
  }

  return { adminProjectStats, adminUserStats, databaseBytes };
}
