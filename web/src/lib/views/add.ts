/**
 * The "add canvases" page (/projects/:id/add; editor or above). **The Next page and
 * GET /api/ui/projects/:id/add call the same function.**
 */

import { appConfig } from '@/config/env';
import type { Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface AddView {
  viewer: ViewerFlags;
  project: Project;
  /** Whether images from other sites can be read through the image proxy. */
  hasProxy: boolean;
}

export async function addView(a: ViewAccess): Promise<AddView> {
  return {
    viewer: viewerFlags(a),
    project: a.project,
    hasProxy: Boolean(appConfig().imageProxyBase),
  };
}
