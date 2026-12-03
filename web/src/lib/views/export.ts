/**
 * The export page (/projects/:id/export). **The Next page and GET /api/ui/projects/:id/export call the same function.**
 *
 * The page loads nothing beyond the project (its export profiles and fields); the export itself runs
 * in the client against /api/v1/projects/:id/export.
 */

import type { Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface ExportView {
  viewer: ViewerFlags;
  project: Project;
}

export async function exportView(a: ViewAccess): Promise<ExportView> {
  return { viewer: viewerFlags(a), project: a.project };
}
