import type { ExportPageItem } from '@/domain/exportRows';
import { deserializeMetadata } from '@/domain/metadata';
import { charExportRow, kaoExportRow } from '@/domain/origin';
import type { ReadContext } from '@/lib/api-route';
import type { Canvas, CharAnnotation, KaoAnnotation } from '@/storage/types';

const isVerified = (p: string) => p === 'fixed' || p === 'rejected';

export interface ExportPageOptions {
  after: string | null;
  limit: number;
  /** 人が確認した注記 (fixed / rejected) だけにする */
  onlyVerified: boolean;
  /** レビュアが承認したコマだけにする */
  onlyApproved: boolean;
  /** コマと史料の資料情報も付ける */
  withMeta: boolean;
}

/** `after` / `limit` / `all` / `approved` / `meta` の取り出し。`/export` と `/export/rows` で同じ規則にする。 */
export function readExportOptions(params: URLSearchParams, forceMeta = false): ExportPageOptions {
  return {
    after: params.get('after'),
    limit: Math.min(Number(params.get('limit') ?? 50) || 50, 200),
    onlyVerified: params.get('all') !== '1',
    onlyApproved: params.get('approved') === '1',
    withMeta: forceMeta || params.get('meta') === '1',
  };
}

/**
 * コマの一覧を書き出し 1 件ずつの形にする。`/export`・`/export/rows`・`/export-profiles/{id}/pages` が共有する。
 * `targets` が書き出す対象、`all` は資料情報を引く史料の範囲（承認で絞る前のコマ）。
 * 人が確認した注記が 1 件も無いコマは、`onlyVerified` のとき items に入らない。
 */
export async function buildExportItems(
  ctx: ReadContext,
  all: Canvas[],
  targets: Canvas[],
  o: { onlyVerified: boolean; withMeta: boolean },
) {
  // コマごとに問い合わせると 200 コマで約 600 回になり、時間切れの恐れがある。ページ分を 1 回ずつでまとめて引く。
  const ids = targets.map((c) => c.id);
  const [charsByCanvas, kaosByCanvas, metaByCanvas] = await Promise.all([
    ctx.repo.listCharsByCanvases(ids),
    ctx.repo.listKaosByCanvases(ids),
    o.withMeta ? ctx.repo.getCanvasMetadataMany(ids) : null,
  ]);

  const items: (ExportPageItem & { sha256: string | null })[] = [];
  for (const canvas of targets) {
    const chars = charsByCanvas.get(canvas.id) ?? [];
    const kaos = kaosByCanvas.get(canvas.id) ?? [];
    const pickChars = o.onlyVerified ? chars.filter((c: CharAnnotation) => isVerified(c.provenance)) : chars;
    const pickKaos = o.onlyVerified ? kaos.filter((k: KaoAnnotation) => isVerified(k.provenance)) : kaos;
    if (o.onlyVerified && pickChars.length === 0 && pickKaos.length === 0) continue;
    const meta = metaByCanvas
      ? { sourceId: canvas.sourceId, sortOrder: canvas.sortOrder, ...deserializeMetadata(metaByCanvas.get(canvas.id) ?? null) }
      : {};
    items.push({
      canvasId: canvas.id,
      imageUrl: canvas.imageUrl,
      label: canvas.label,
      width: canvas.width,
      height: canvas.height,
      iiifWidth: canvas.iiifWidth,
      iiifHeight: canvas.iiifHeight,
      iiifCanvasId: canvas.iiifCanvasId,
      sha256: canvas.sha256,
      // at / ab (文字) と ap / ab (花押) が「モデルの出力 → 人の最終値」の対 (domain/origin.ts)
      chars: pickChars.map(charExportRow),
      kaos: pickKaos.map(kaoExportRow),
      ...meta,
    });
  }

  const sources: Record<string, { title: string; sortOrder: number; metadata: unknown; links: unknown }> = {};
  if (o.withMeta && items.length > 0) {
    for (const s of await ctx.repo.listSourcesForExport([...new Set(all.map((c) => c.sourceId))])) {
      sources[s.id] = { title: s.title, sortOrder: s.sortOrder, ...deserializeMetadata(s.metadata) };
    }
  }

  return { items, sources };
}

/**
 * 書き出しの 1 ページ分（コマ ID のカーソル順）。`/export` と `/export/rows` が共有する。
 * 承認で絞る時も、カーソルは絞る前の並びのまま進める（`nextAfter` は取りこぼさない）。
 */
export async function loadExportPage(ctx: ReadContext, projectId: string, o: ExportPageOptions) {
  const canvases = await ctx.repo.listCanvasPage(projectId, o.after, o.limit);
  const targets = o.onlyApproved ? canvases.filter((c) => c.status === 'approved') : canvases;
  const { items, sources } = await buildExportItems(ctx, canvases, targets, o);
  // 次ページのカーソル。返したコマが limit 未満なら終端。
  const nextAfter = canvases.length === o.limit ? canvases[canvases.length - 1].id : null;
  return { items, sources, nextAfter };
}
