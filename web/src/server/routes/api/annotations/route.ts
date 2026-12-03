import { apiError, jsonResponse, withAuth } from '@/lib/api-route';
import {
  LEGACY_GONE_MESSAGE,
  filterItemsByTag,
  groupByManifest,
  legacyUserId,
  noteToLegacyItem,
  parseTagFilter,
  summarize,
} from '@/domain/legacyAnnotations';

/**
 * Compatibility read API for the old anno (iiif-annotator) `GET /api/annotations`, kept so the kojima archive
 * ingest works unchanged after anno stops. Same path, parameters and JSON as anno:
 *
 *   ?manifestIds=a,b[&canvasId=…][&tag=OCR | -OCR | A,-B]   → { userId, annotations: [{ manifestId, items }] }
 *   ?mine=1[&tag=…]                                         → { userId, items }
 *   ?summary=1                                              → { userId, manifests: [{ manifestId, total, canvases }] }
 *
 * Auth: a user API key (X-API-Key or Authorization: Bearer, no `sh_` prefix needed — anno's keys are imported
 * by hash). Returns the notes of projects the key's user owns, matched by manifest URL (sources.source_url)
 * and canvas id (canvases.iiif_canvas_id), in canvas coordinates. `format=iiif` is not supported.
 * Writes are gone (410). Remove this route once kojima reads /api/v1.
 */
export const GET = withAuth(async (req, ctx) => {
  if (!ctx.user) return apiError(401, 'API key required');
  const url = new URL(req.url);
  const q = url.searchParams;
  const userId = legacyUserId(ctx.user);
  const tagFilter = parseTagFilter(q.get('tag'));

  if (q.get('format')) {
    return apiError(400, 'format is not supported by the compatibility API; read the items as JSON');
  }

  const toItems = async (manifestUrls: string[] | null, iiifCanvasId: string | null) => {
    const rows = await ctx.repo.listNotesForLegacyApi(ctx.user!.id, { manifestUrls, iiifCanvasId });
    return filterItemsByTag(
      rows.map((r) => noteToLegacyItem(r, userId)),
      tagFilter,
    );
  };

  if (q.get('summary')) {
    const items = await toItems(null, null);
    return jsonResponse({ userId, manifests: summarize(items) });
  }
  if (q.get('mine')) {
    return jsonResponse({ userId, items: await toItems(null, null) });
  }

  const raw = q.get('manifestIds');
  if (!raw) return apiError(400, 'manifestIds query parameter is required');
  const manifestIds = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (manifestIds.length === 0) return apiError(400, 'At least one manifestId is required');

  // anno narrows to one canvas only when exactly one manifest is given.
  const canvasId = q.get('canvasId');
  const items = await toItems(manifestIds, canvasId && manifestIds.length === 1 ? canvasId : null);
  return jsonResponse({ userId, annotations: groupByManifest(items, manifestIds) });
});

const gone = async () => apiError(410, LEGACY_GONE_MESSAGE, { api: '/api/v1' });

/** anno's writes. 410 Gone, whatever the credentials. */
export const POST = gone;
export const PUT = gone;
export const PATCH = gone;
export const DELETE = gone;
