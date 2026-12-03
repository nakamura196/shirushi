/**
 * The site-admin pages (/admin/projects, /admin/users): one row per project or per user. **The Next pages
 * and GET /api/ui/admin/projects, /api/ui/admin/users call the same functions.**
 *
 * Site admins only: anyone else (including anonymous) gets HttpError(404), so the page does not
 * reveal that it exists. Read only.
 */

import { HttpError } from '@/auth/http-error';
import type { AdminUserStats, CanvasStatus, ProjectLastActivity, Repository, User, Visibility } from '@/storage/types';

/**
 * Bytes per row, table plus its indexes, to estimate how much of the database each project takes.
 * Measured on production Turso on 2026-11-16 (dbstat: SUM(pgsize) per table incl. indexes / rows;
 * chars 94 MB / 140,766 rows, activity 22 MB / 32,369, kaos 10 MB / 19,374, canvases 5.6 MB / 5,360,
 * canvas_snapshots 0.76 MB / 1,974; together 133 of the 134 MB total). marks and notes were empty,
 * so theirs are guesses. Re-measure with:
 *   SELECT m.tbl_name, SUM(s.pgsize) FROM dbstat s JOIN sqlite_master m ON m.name = s.name GROUP BY 1
 * (dbstat walks every page, so it is not run from the page.) Inline thumbnails are inside `canvases`.
 */
export const ESTIMATED_ROW_BYTES = {
  canvases: 1040,
  chars: 670,
  kaos: 540,
  activity: 690,
  snapshots: 380,
  marks: 300,
  notes: 600,
} as const;

/** Days of human activity counted in the users view. */
export const RECENT_ACTIVITY_DAYS = 30;

export interface AdminProjectRow {
  id: string;
  title: string;
  ownerName: string;
  ownerEmail: string;
  visibility: Visibility;
  personal: boolean;
  nCanvases: number;
  status: Record<CanvasStatus, number>;
  nChars: number;
  nKaos: number;
  nMarks: number;
  nNotes: number;
  lastActivity: Pick<ProjectLastActivity, 'at' | 'userName'> | null;
  /** Estimated bytes in the database (row counts x ESTIMATED_ROW_BYTES). */
  estimatedBytes: number;
}

export interface AdminProjectsView {
  projects: AdminProjectRow[];
  /** page_count x page_size, or null when it could not be read. */
  totalBytes: number | null;
  /** Sum of the rows' estimates (all projects, personal ones included). */
  estimatedBytes: number;
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  nOwned: number;
  memberships: Partial<Record<'owner' | 'reviewer' | 'editor' | 'viewer', number>>;
  hasPersonalProject: boolean;
  lastSeenAt: string;
  lastActivityAt: string | null;
  recentActivity: number;
}

export interface AdminUsersView {
  users: AdminUserRow[];
  days: number;
}

function requireAdmin(user: User | null): void {
  if (!user?.isAdmin) throw new HttpError(404, 'Not found');
}

export async function adminProjectsView(repo: Repository, user: User | null): Promise<AdminProjectsView> {
  requireAdmin(user);
  const [stats, totalBytes] = await Promise.all([repo.adminProjectStats(), repo.databaseBytes()]);
  const projects = stats.map((s): AdminProjectRow => {
    const nCanvases = Object.values(s.canvasStatus).reduce((a, b) => a + b, 0);
    const estimatedBytes =
      nCanvases * ESTIMATED_ROW_BYTES.canvases +
      s.nChars * ESTIMATED_ROW_BYTES.chars +
      s.nKaos * ESTIMATED_ROW_BYTES.kaos +
      s.nMarks * ESTIMATED_ROW_BYTES.marks +
      s.nNotes * ESTIMATED_ROW_BYTES.notes +
      s.nActivity * ESTIMATED_ROW_BYTES.activity +
      s.nSnapshots * ESTIMATED_ROW_BYTES.snapshots;
    return {
      id: s.id,
      title: s.title,
      ownerName: s.ownerName,
      ownerEmail: s.ownerEmail,
      visibility: s.visibility,
      personal: s.personalOf !== null,
      nCanvases,
      status: s.canvasStatus,
      nChars: s.nChars,
      nKaos: s.nKaos,
      nMarks: s.nMarks,
      nNotes: s.nNotes,
      lastActivity: s.lastActivity ? { at: s.lastActivity.at, userName: s.lastActivity.userName } : null,
      estimatedBytes,
    };
  });
  return { projects, totalBytes, estimatedBytes: projects.reduce((a, p) => a + p.estimatedBytes, 0) };
}

export async function adminUsersView(repo: Repository, user: User | null): Promise<AdminUsersView> {
  requireAdmin(user);
  const since = new Date(Date.now() - RECENT_ACTIVITY_DAYS * 86_400_000).toISOString();
  const users: AdminUserStats[] = await repo.adminUserStats(since);
  return { users, days: RECENT_ACTIVITY_DAYS };
}
