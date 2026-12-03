import { HttpError, jsonResponse, optionalString, readJson, withAuth } from '@/lib/api-route';
import { parseMode } from '@/domain/metadata';
import { metadataFromIiifManifest } from '@/inference/iiif-metadata';
import {
  applyMetadataItems,
  badRequest,
  fetchIiifJson,
  requireSourceRole,
  type MetadataItem,
} from '@/lib/metadata';

/**
 * IIIF マニフェストの書誌を、史料とそのコマに入れる。
 *
 * マニフェストの `metadata` / `homepage` などが史料の欄に、各キャンバスのものが
 * **iiif canvas id が一致するコマ**の欄に入る。マニフェストは既定で史料の登録元
 * (`sourceUrl`) を読む。CLI など別経路で登録して登録元が空なら `manifestUrl` で渡す。
 *
 * 既定は merge なので、人が画面や表計算で足した項目は消えない。
 * 同じマニフェストを何度流しても、値が変わらなければ何も書かない。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { source } = await requireSourceRole(ctx, id, 'editor');
  const body = await readJson(req);
  const mode = badRequest(() => parseMode(body.mode));

  const manifestUrl = optionalString(body, 'manifestUrl') ?? source.sourceUrl;
  if (!manifestUrl) {
    throw new HttpError(400, 'この史料には登録元のマニフェストがありません。manifestUrl を指定してください');
  }

  const parsed = metadataFromIiifManifest(await fetchIiifJson(manifestUrl));
  if (!parsed) throw new HttpError(400, 'IIIF Presentation のマニフェストとして読めません');

  const items: MetadataItem[] = [{ key: { sourceId: id }, patch: parsed.manifest }];
  for (const [canvasId, patch] of parsed.canvases) {
    items.push({ key: { iiifCanvasId: canvasId }, patch });
  }

  const result = await applyMetadataItems(ctx, source.projectId, items, mode);
  return jsonResponse({
    manifestUrl,
    source: { entries: parsed.manifest.metadata.length, links: parsed.manifest.links.length },
    canvasesInManifest: parsed.canvases.size,
    ...result,
  });
});
