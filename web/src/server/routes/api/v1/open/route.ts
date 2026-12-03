import { HttpError, jsonResponse, optionalString, readJson, withAuth } from '@/lib/api-route';
import { openCollection, openManifest } from '@/lib/open';

/**
 * Open an IIIF manifest or collection by URL, in the signed-in user's own (private) projects.
 * Idempotent: the same URL always lands on the same project / source.
 *
 *   POST /api/v1/open  { "manifest": "<url>", "canvas": "<iiif canvas id>" }
 *     personal project -> source for the manifest -> the canvas to show (`canvasId`, null while
 *     the source has no canvases: the page then registers them in the browser and calls again)
 *   POST /api/v1/open  { "collection": "<url>" }
 *     project for the collection -> one source per listed manifest (no canvases written yet)
 *
 * Session only: a project API key belongs to one project and must not create the user's others.
 */
export const POST = withAuth(async (req, ctx) => {
  if (ctx.via !== 'session') throw new HttpError(403, 'ログインした画面からのみ使えます');
  const body = await readJson(req);
  const manifest = optionalString(body, 'manifest');
  const collection = optionalString(body, 'collection');
  if (!manifest === !collection) throw new HttpError(400, 'manifest か collection のどちらか一方を指定してください');
  if (collection) return jsonResponse(await openCollection(ctx.repo, ctx.user, { collection }));
  return jsonResponse(
    await openManifest(ctx.repo, ctx.user, { manifest: manifest!, canvas: optionalString(body, 'canvas') ?? null }),
  );
});
