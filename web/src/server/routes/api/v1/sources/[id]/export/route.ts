import {
  attachAnnotationsToManifest,
  buildAnnotationPage,
  buildTei,
  manifestFromCanvases,
  type ExportAnno,
} from '@/domain/annoExport';
import {
  canvasInfo,
  canvasUriOf,
  download,
  loadAnnos,
  readInclude,
  requireSourceRead,
  sortCanvases,
} from '@/lib/anno-export';
import { HttpError, jsonResponse, withOptionalAuth } from '@/lib/api-route';
import { fetchIiifJson } from '@/lib/metadata';

/** Canvases per database round trip (the json_each lookups). */
const CHUNK = 100;

/**
 * One source (a manifest) as IIIF or TEI. Notes and chars (`include=notes,chars`, default both).
 *
 *   GET /api/v1/sources/{id}/export?format=annotations → JSON array of AnnotationPages
 *   GET /api/v1/sources/{id}/export?format=manifest    → the source's manifest with `annotations` on each canvas
 *   GET /api/v1/sources/{id}/export?format=tei         → TEI XML with one surface per canvas
 *
 * `manifest` re-fetches the registered manifest (`sourceUrl`) when it is Presentation 3. For anything else
 * (Presentation 2, unreachable, not a IIIF source) it builds a minimal Presentation 3 manifest from the source's canvases.
 */
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { source } = await requireSourceRead(ctx, id);
  const url = new URL(req.url);
  const format = url.searchParams.get('format') ?? 'annotations';
  if (!['annotations', 'manifest', 'tei'].includes(format)) throw new HttpError(400, 'format は annotations / manifest / tei です');
  const inc = readInclude(url.searchParams);
  const tagsAsBodies = url.searchParams.get('tags') === 'bodies';

  const canvases = sortCanvases(await ctx.repo.listCanvases(id));
  const annosBy = new Map<string, ExportAnno[]>();
  for (let i = 0; i < canvases.length; i += CHUNK) {
    const part = await loadAnnos(ctx, canvases.slice(i, i + CHUNK).map((c) => c.id), inc);
    for (const [k, v] of part) annosBy.set(k, v);
  }
  const manifestUri = source.sourceType === 'iiif' ? source.sourceUrl : null;
  const base = source.title || id;

  if (format === 'tei') {
    const surfaces = canvases
      .filter((c) => annosBy.has(c.id))
      .map((c) => ({ canvas: canvasInfo(c), canvasUri: canvasUriOf(url.origin, c), annos: annosBy.get(c.id)! }));
    return download(buildTei(surfaces, { title: base, manifestUri }), 'application/xml', `${id}.tei.xml`);
  }

  const pages = new Map<string, Record<string, unknown>>();
  for (const c of canvases) {
    const annos = annosBy.get(c.id);
    if (!annos) continue;
    const uri = canvasUriOf(url.origin, c);
    pages.set(uri, buildAnnotationPage(canvasInfo(c), annos, { canvasUri: uri, manifestUri, tagsAsBodies }));
  }

  if (format === 'annotations') {
    const list = [...pages.values()];
    return url.searchParams.get('download') === '1'
      ? download(JSON.stringify(list, null, 2), 'application/json', `${id}.annotations.json`)
      : jsonResponse(list);
  }

  // manifest
  let manifest: Record<string, unknown> | null = null;
  if (manifestUri) {
    try {
      manifest = attachAnnotationsToManifest(await fetchIiifJson(manifestUri), pages);
    } catch {
      manifest = null;
    }
  }
  if (!manifest) {
    const built = manifestFromCanvases(
      `${url.origin}/api/v1/sources/${id}/export?format=manifest`,
      base,
      canvases.map((c) => ({ uri: canvasUriOf(url.origin, c), canvas: canvasInfo(c) })),
    );
    manifest = attachAnnotationsToManifest(built, pages)!;
  }
  return download(JSON.stringify(manifest, null, 2), 'application/ld+json', `${id}.manifest.json`);
});
