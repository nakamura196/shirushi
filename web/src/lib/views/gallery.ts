/**
 * The crop gallery (/canvases/:id/gallery). **The Next page and GET /api/ui/canvases/:id/gallery call the same function.**
 *
 * Data only; the page resolves the task and labels from `project` in the viewer's language.
 */

import type { Canvas, CharAnnotation, KaoAnnotation, Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface GalleryView {
  viewer: ViewerFlags;
  canvas: Canvas;
  project: Project;
  chars: CharAnnotation[];
  kaos: KaoAnnotation[];
}

export async function galleryView(a: ViewAccess & { canvas: Canvas }): Promise<GalleryView> {
  const { repo, canvas, project } = a;
  const [chars, kaos] = await Promise.all([repo.listChars(canvas.id), repo.listKaos(canvas.id)]);
  return { viewer: viewerFlags(a), canvas, project, chars, kaos };
}
