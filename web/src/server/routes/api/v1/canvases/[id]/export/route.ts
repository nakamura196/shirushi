import { buildAnnotationPage, buildTei } from '@/domain/annoExport';
import { canvasInfo, canvasUriOf, download, loadAnnos, readInclude } from '@/lib/anno-export';
import { HttpError, jsonResponse, requireCanvasRole, withOptionalAuth } from '@/lib/api-route';

/**
 * One canvas as a IIIF Presentation 3 AnnotationPage or as TEI. Notes and chars (`include=notes,chars`, default both).
 * Coordinates are converted from image pixels to canvas pixels (domain/annoExport.ts).
 *
 *   GET /api/v1/canvases/{id}/export?format=annotations   → AnnotationPage (JSON-LD)
 *   GET /api/v1/canvases/{id}/export?format=tei           → TEI XML
 *   optional: include=notes|chars|notes,chars  tags=bodies (tags as `tagging` bodies)  download=1
 */
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'viewer');
  const url = new URL(req.url);
  const format = url.searchParams.get('format') ?? 'annotations';
  const inc = readInclude(url.searchParams);
  const annos = (await loadAnnos(ctx, [id], inc)).get(id) ?? [];
  const info = canvasInfo(canvas);
  const canvasUri = canvasUriOf(url.origin, canvas);

  if (format === 'annotations') {
    const page = buildAnnotationPage(info, annos, { canvasUri, tagsAsBodies: url.searchParams.get('tags') === 'bodies' });
    return url.searchParams.get('download') === '1'
      ? download(JSON.stringify(page, null, 2), 'application/ld+json', `${id}.annotations.json`)
      : jsonResponse(page);
  }
  if (format === 'tei') {
    return download(buildTei([{ canvas: info, canvasUri, annos }], { title: `${project.title} / ${canvas.label}` }), 'application/xml', `${id}.tei.xml`);
  }
  throw new HttpError(400, 'format は annotations か tei です');
});
