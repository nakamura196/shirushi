import { canvasInfo, canvasUriOf, loadAnnos, readInclude } from '@/lib/anno-export';
import { jsonResponse, requireProjectRole, withProjectRead } from '@/lib/api-route';

/**
 * Notes and chars of a project, a page of canvases at a time (canvas id cursor, like /export).
 * The export screen builds the IIIF / TEI files from these items with domain/annoExport.ts.
 * Canvases with no annotations are skipped. Coordinates are image pixels; use `canvas.iiifWidth` etc. to convert.
 *
 *   GET /api/v1/projects/{id}/export/anno?after=<canvasId>&limit=50&include=notes,chars
 *   → { items: [{ canvasUri, sourceId, canvas, annos }], sources: { id: { title, manifestUri } }, nextAfter }
 */
export const GET = withProjectRead(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');
  const url = new URL(req.url);
  const inc = readInclude(url.searchParams);
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 50) || 50, 200);
  const canvases = await ctx.repo.listCanvasPage(id, url.searchParams.get('after'), limit);
  const annos = await loadAnnos(ctx, canvases.map((c) => c.id), inc);
  const items = canvases
    .filter((c) => annos.has(c.id))
    .map((c) => ({ canvasUri: canvasUriOf(url.origin, c), sourceId: c.sourceId, canvas: canvasInfo(c), annos: annos.get(c.id)! }));
  const sources: Record<string, { title: string; manifestUri: string | null; sortOrder: number }> = {};
  if (items.length > 0) {
    for (const s of await ctx.repo.listSources(id)) {
      sources[s.id] = { title: s.title, manifestUri: s.sourceType === 'iiif' ? s.sourceUrl : null, sortOrder: s.sortOrder };
    }
  }
  return jsonResponse({ items, sources, nextAfter: canvases.length === limit ? canvases[canvases.length - 1].id : null });
});
