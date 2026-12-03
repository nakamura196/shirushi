/**
 * Shared loading for the IIIF / TEI exports (domain/annoExport.ts builds the output).
 * Notes and chars go through the same path, so every project gets both.
 */

import { charAnno, noteAnno, type ExportAnno, type ExportCanvasInfo } from '@/domain/annoExport';
import { HttpError, requireProjectRole, type ReadContext } from '@/lib/api-route';
import type { Canvas } from '@/storage/types';

export interface AnnoInclude {
  notes: boolean;
  chars: boolean;
}

/** `include=notes,chars` (default: both). `notes` or `chars` alone selects just that layer. */
export function readInclude(params: URLSearchParams): AnnoInclude {
  const v = params.get('include');
  if (!v || v === 'all') return { notes: true, chars: true };
  const parts = v.split(',').map((s) => s.trim());
  const inc = { notes: parts.includes('notes'), chars: parts.includes('chars') };
  if (!inc.notes && !inc.chars) throw new HttpError(400, 'include は notes, chars のどちらか (または両方) を指定してください');
  return inc;
}

/** The canvas id used in the output: the IIIF canvas id, or a Studio URL when the canvas has none. */
export function canvasUriOf(origin: string, c: Pick<Canvas, 'id' | 'iiifCanvasId'>): string {
  return c.iiifCanvasId || `${origin}/api/v1/canvases/${c.id}`;
}

export const canvasInfo = (c: Canvas): ExportCanvasInfo => ({
  id: c.id,
  label: c.label,
  imageUrl: c.imageUrl,
  width: c.width,
  height: c.height,
  iiifWidth: c.iiifWidth,
  iiifHeight: c.iiifHeight,
  sortOrder: c.sortOrder,
});

/** Annotations of the given canvases (notes first, then chars in reading order). Canvases with none have no key. */
export async function loadAnnos(ctx: ReadContext, canvasIds: string[], inc: AnnoInclude): Promise<Map<string, ExportAnno[]>> {
  const [notes, chars] = await Promise.all([
    inc.notes ? ctx.repo.listNotesByCanvases(canvasIds) : null,
    inc.chars ? ctx.repo.listCharsByCanvases(canvasIds) : null,
  ]);
  const out = new Map<string, ExportAnno[]>();
  for (const id of canvasIds) {
    const list: ExportAnno[] = [];
    for (const n of notes?.get(id) ?? []) list.push(noteAnno(n));
    for (const c of [...(chars?.get(id) ?? [])].sort((a, b) => a.readingOrder - b.readingOrder)) {
      if (c.text) list.push(charAnno(c));
    }
    if (list.length > 0) out.set(id, list);
  }
  return out;
}

/** A source, with the viewer check on its project. 404 for a source the caller cannot read. */
export async function requireSourceRead(ctx: ReadContext, sourceId: string) {
  const source = await ctx.repo.findSource(sourceId);
  if (!source) throw new HttpError(404, '史料が見つかりません');
  const { project } = await requireProjectRole(ctx, source.projectId, 'viewer');
  return { source, project };
}

export function download(body: string, contentType: string, filename: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': `${contentType}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    },
  });
}

/** Canvases of a source in reading order. */
export const sortCanvases = (cs: Canvas[]): Canvas[] => [...cs].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
