import { jsonResponse, readJson, withAuth } from '@/lib/api-route';
import { deserializeMetadata, parseMetadata, parseMode } from '@/domain/metadata';
import { applyMetadataItems, badRequest, requireSourceRole } from '@/lib/metadata';

/** 史料 1 件の書誌メタデータ。 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireSourceRole(ctx, id, 'viewer');
  return jsonResponse(deserializeMetadata(await ctx.repo.getSourceMetadata(id)));
});

/** 書き換える。既定は merge、`mode: "replace"` で丸ごと置き換え。 */
export const PUT = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { source } = await requireSourceRole(ctx, id, 'editor');
  const body = await readJson(req);
  const mode = badRequest(() => parseMode(body.mode));
  const patch = badRequest(() => parseMetadata(body, 'body', { allowEmptyValues: mode === 'merge' }));
  const result = await applyMetadataItems(ctx, source.projectId, [{ key: { sourceId: id }, patch }], mode);
  return jsonResponse({
    ...deserializeMetadata(await ctx.repo.getSourceMetadata(id)),
    updated: result.updated > 0,
  });
});
