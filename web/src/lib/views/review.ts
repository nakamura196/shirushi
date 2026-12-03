/**
 * The review page (/projects/:id/review). **The Next page and GET /api/ui/projects/:id/review call the same function.**
 *
 * Data only. The page resolves the task, vocabulary and labels from `project` in the viewer's language.
 * Worker names in the help requests are hidden here (lib/worker-names.ts).
 */

import type { HelpRequest, Project, ReviewQueueItem } from '@/storage/types';
import { hideUserNames } from '@/lib/worker-names';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface ReviewTotals {
  total: number;
  approved: number;
  needsReview: number;
}

export interface ReviewView {
  viewer: ViewerFlags;
  project: Project;
  /** Canvases waiting for review, oldest first (at most 100). */
  queue: ReviewQueueItem[];
  help: HelpRequest[];
  totals: ReviewTotals;
}

export async function reviewView(a: ViewAccess): Promise<ReviewView> {
  const { repo, project } = a;
  const viewer = viewerFlags(a);
  const [queue, sources, helpRows] = await Promise.all([
    repo.listReviewQueue(project.id, { limit: 100, order: 'updated_at' }),
    repo.listSources(project.id),
    repo.listHelpRequests(project.id, 50),
  ]);
  const totals = sources.reduce<ReviewTotals>(
    (t, s) => ({ total: t.total + s.nCanvases, approved: t.approved + s.nDone, needsReview: t.needsReview + s.nReview }),
    { total: 0, approved: 0, needsReview: 0 },
  );
  return { viewer, project, queue, help: hideUserNames(helpRows, viewer.seesMembers), totals };
}
