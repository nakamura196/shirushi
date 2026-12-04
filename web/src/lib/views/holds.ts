/**
 * The past-holds pages. **The Next pages and GET /api/ui/projects/:id/holds[/:holdId] call the same functions.**
 *
 * - The list (/projects/:id/holds): every hold in the project, open and resolved, one or two lines each,
 *   no replies. The page groups them by source (帖) and filters them in the browser, so all come in one request.
 * - One hold (/projects/:id/holds/:holdId): the row with its image, the question, the replies, how it was settled.
 *
 * Worker names are hidden from outsiders here, before the data leaves the server (lib/worker-names.ts).
 */

import { HttpError } from '@/auth/http-error';
import { OUTSIDER_WORKER_LABEL, hideUserNames } from '@/lib/worker-names';
import type { HoldDetail, HoldStatus, HoldSummary, HoldThread, Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

/** Enough for any koui project so far; the page says so when it is reached. */
export const HOLDS_PAGE_LIMIT = 1000;

export interface HoldsView {
  viewer: ViewerFlags;
  project: Pick<Project, 'id' | 'title'>;
  hasGuidelines: boolean;
  holds: HoldSummary[];
  /** True when there may be more than `holds` (the limit was reached). */
  truncated: boolean;
}

/** Holds with names hidden for viewers who may not see members. Shared with GET /api/v1/projects/:id/holds. */
export async function listVisibleHolds(
  a: ViewAccess,
  opts: { status: HoldStatus; limit: number },
): Promise<HoldThread[]> {
  const seesMembers = viewerFlags(a).seesMembers;
  const holds = await a.repo.listHoldThreads(a.project.id, opts);
  return hideUserNames(holds, seesMembers, OUTSIDER_WORKER_LABEL).map((h) => ({
    ...h,
    replies: hideUserNames(h.replies, seesMembers, OUTSIDER_WORKER_LABEL),
  }));
}

export async function holdsView(a: ViewAccess): Promise<HoldsView> {
  const seesMembers = viewerFlags(a).seesMembers;
  const holds = hideUserNames(
    await a.repo.listHoldSummaries(a.project.id, { status: 'all', limit: HOLDS_PAGE_LIMIT }),
    seesMembers,
    OUTSIDER_WORKER_LABEL,
  );
  return {
    viewer: viewerFlags(a),
    project: { id: a.project.id, title: a.project.title },
    hasGuidelines: a.project.guidelines.trim() !== '',
    holds,
    truncated: holds.length >= HOLDS_PAGE_LIMIT,
  };
}

export interface HoldDetailView {
  viewer: ViewerFlags;
  project: Pick<Project, 'id' | 'title'>;
  hold: HoldDetail;
}

/** One hold with names hidden for viewers who may not see members. `null` when there is no such hold. */
export async function getVisibleHold(a: ViewAccess, holdId: string): Promise<HoldDetail | null> {
  const seesMembers = viewerFlags(a).seesMembers;
  const hold = await a.repo.getHoldDetail(a.project.id, holdId);
  if (!hold) return null;
  const [named] = hideUserNames([hold], seesMembers, OUTSIDER_WORKER_LABEL);
  return { ...named, replies: hideUserNames(hold.replies, seesMembers, OUTSIDER_WORKER_LABEL) };
}

/** Throws HttpError(404) when `holdId` is not a hold in the project. */
export async function holdDetailView(a: ViewAccess, holdId: string): Promise<HoldDetailView> {
  const hold = await getVisibleHold(a, holdId);
  if (!hold) throw new HttpError(404, '保留が見つかりません');
  return { viewer: viewerFlags(a), project: { id: a.project.id, title: a.project.title }, hold };
}
