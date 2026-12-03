/**
 * The past-holds page (/projects/:id/holds). **The Next page and GET /api/ui/projects/:id/holds call the same function.**
 *
 * Every hold in the project, open and resolved, with its replies and how it was settled.
 * The page groups them by source (帖) and filters them in the browser, so all of them come in one request.
 * Worker names are hidden from outsiders here, before the data leaves the server (lib/worker-names.ts).
 */

import { OUTSIDER_WORKER_LABEL, hideUserNames } from '@/lib/worker-names';
import type { HoldStatus, HoldThread, Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

/** Enough for any koui project so far; the page says so when it is reached. */
export const HOLDS_PAGE_LIMIT = 1000;

export interface HoldsView {
  viewer: ViewerFlags;
  project: Pick<Project, 'id' | 'title'>;
  hasGuidelines: boolean;
  holds: HoldThread[];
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
  const holds = await listVisibleHolds(a, { status: 'all', limit: HOLDS_PAGE_LIMIT });
  return {
    viewer: viewerFlags(a),
    project: { id: a.project.id, title: a.project.title },
    hasGuidelines: a.project.guidelines.trim() !== '',
    holds,
    truncated: holds.length >= HOLDS_PAGE_LIMIT,
  };
}
