/**
 * The guidelines page (/projects/:id/guidelines). **The Next page and GET /api/ui/projects/:id/guidelines call the same function.**
 *
 * Nothing beyond the project (its guidelines text) and what the viewer may do (the owner edits).
 */

import type { Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface GuidelinesView {
  viewer: ViewerFlags;
  project: Project;
}

export async function guidelinesView(a: ViewAccess): Promise<GuidelinesView> {
  return { viewer: viewerFlags(a), project: a.project };
}
