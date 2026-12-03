/**
 * The koui admin page (/projects/:id/koui-admin, owner only). **The Next page and
 * GET /api/ui/projects/:id/koui-admin call the same function.**
 *
 * The caller has already checked the owner role (names are shown as they are: owners see members).
 * Throws HttpError(404) when the project is not a koui project.
 */

import { HttpError } from '@/auth/http-error';
import { ranking, sum, weekStart, type Tally } from '@/domain/koui-stats';
import { todayInTz } from '@/lib/clock';
import type { KouiFix, KouiWorker } from '@/storage/types';
import type { ViewAccess } from './access';

/** The fix list shows this many rows; the rest goes through the TSV export. */
export const KOUI_ADMIN_FIX_ROWS = 200;

export interface KouiAdminPerson extends KouiWorker {
  today: Tally;
  week: Tally;
  month: Tally;
}

export interface KouiAdminView {
  project: { id: string; title: string };
  people: KouiAdminPerson[];
  /** Workers with counts who are not in the participants list. */
  unknown: number;
  /** The first KOUI_ADMIN_FIX_ROWS rows. */
  fixes: KouiFix[];
  fixesTotal: number;
  /** Rows whose reading was deleted. */
  deleted: number;
}

export async function kouiAdminView(a: ViewAccess): Promise<KouiAdminView> {
  const { repo, project } = a;
  const id = project.id;
  if (project.workflow !== 'koui') throw new HttpError(404, 'プロジェクトが見つかりません');

  const [p, fixes] = await Promise.all([repo.kouiProgress(id, 200), repo.kouiFixes(id)]);
  const today = todayInTz('Asia/Tokyo');
  const w0 = weekStart(today);
  const m0 = today.slice(0, 8) + '01';
  const people = p.workers.map((w) => {
    const mine = (from: string) => sum(p.daily, (r) => r.userId === w.userId && r.day >= from);
    return { ...w, today: mine(today), week: mine(w0), month: mine(m0) };
  });
  return {
    project: { id, title: project.title },
    people,
    unknown: ranking(p, '0000').length - people.length,
    fixes: fixes.slice(0, KOUI_ADMIN_FIX_ROWS),
    fixesTotal: fixes.length,
    deleted: fixes.filter((f) => f.after === '').length,
  };
}
