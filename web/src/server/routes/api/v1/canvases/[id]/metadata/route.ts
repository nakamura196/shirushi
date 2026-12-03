import { jsonResponse, readJson, requireCanvasRole, withAuth } from '@/lib/api-route';
import { deserializeMetadata, parseMetadata, parseMode } from '@/domain/metadata';
import { applyMetadataItems, badRequest } from '@/lib/metadata';

/**
 * コマ 1 件の書誌メタデータ。
 *
 * エディタの初期読み込み (GET /canvases/{id}) には混ぜない。注記を直す操作のたびに
 * 読み直す応答を太らせないため、欄を開いた時にだけ取りに来る。
 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireCanvasRole(ctx, id, 'viewer');
  return jsonResponse(deserializeMetadata(await ctx.repo.getCanvasMetadata(id)));
});

/** 書き換える。既定は merge、`mode: "replace"` で丸ごと置き換え。 */
export const PUT = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);
  const mode = badRequest(() => parseMode(body.mode));
  const patch = badRequest(() => parseMetadata(body, 'body', { allowEmptyValues: mode === 'merge' }));
  const result = await applyMetadataItems(ctx, canvas.projectId, [{ key: { canvasId: id }, patch }], mode);
  return jsonResponse({
    ...deserializeMetadata(await ctx.repo.getCanvasMetadata(id)),
    updated: result.updated > 0,
  });
});
