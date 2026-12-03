import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';
import { parseMode } from '@/domain/metadata';
import { applyMetadataItems, badRequest, METADATA_BATCH_MAX, parseItem } from '@/lib/metadata';

/**
 * 書誌メタデータの一括投入 (docs/IMPORT_FORMAT.md「メタデータ」)。
 *
 * 1 件ごとに書き込み先を `sourceId` / `sourceTitle` / `canvasId` / `iiifCanvasId` /
 * `imageUrl` のどれか 1 つで指す。**登録済みの史料・コマに後から足す**ための口で、
 * 新しいコマは作らない。
 *
 * 既定は merge (送った項目名だけ差し替える)。見つからない指定は落とさずに
 * `notFound` で返す — 表計算の 1 行の誤りで全体を止めないため。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'editor');
  const body = await readJson(req);
  const mode = badRequest(() => parseMode(body.mode));

  const raw = body.items;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, 'items は 1 件以上の配列である必要があります');
  }
  if (raw.length > METADATA_BATCH_MAX) {
    throw new HttpError(400, `一度に送れるのは ${METADATA_BATCH_MAX} 件までです`);
  }

  const items = raw.map((r, i) => parseItem(r, i, mode));
  return jsonResponse(await applyMetadataItems(ctx, id, items, mode));
});
