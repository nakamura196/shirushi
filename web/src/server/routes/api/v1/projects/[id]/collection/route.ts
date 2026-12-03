import { jsonResponse, readJson, requireProjectRole, requireString, withAuth } from '@/lib/api-route';
import { HttpError } from '@/lib/api-route';
import { isHttpUrl } from '@/domain/metadata';
import { syncCollectionSources } from '@/lib/open';

/**
 * Add the manifests of an IIIF Collection to this project as sources ("コマを追加" with a
 * collection URL). Only the listing is read: sources are created empty and their canvases are
 * written when a source is first opened. Sources whose manifest URL is already in the project
 * are left alone, so calling it again only adds what is new.
 *
 *   POST /api/v1/projects/{id}/collection  { "collection": "<url>" }
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'editor');
  const body = await readJson(req);
  const collection = requireString(body, 'collection').trim();
  if (!isHttpUrl(collection)) throw new HttpError(400, 'collection は http(s) の URL です');
  return jsonResponse(await syncCollectionSources(ctx.repo, id, collection));
});
