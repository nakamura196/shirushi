import {
  HttpError,
  jsonResponse,
  readJson,
  requireProjectRole,
  requireString,
  withAuth,
} from '@/lib/api-route';
import { isHttpUrl } from '@/domain/metadata';
import { uid } from '@/storage/d1/shared';
import type { CanvasInput } from '@/storage/types';

/** 史料に属するコマの一覧。 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');
  const sourceId = new URL(req.url).searchParams.get('sourceId');
  if (!sourceId) throw new HttpError(400, 'sourceId が必要です');
  const source = await ctx.repo.findSource(sourceId);
  if (!source || source.projectId !== id) throw new HttpError(404, '史料が見つかりません');
  return jsonResponse({ canvases: await ctx.repo.listCanvases(sourceId) });
});

/**
 * コマの一括登録。
 *
 * 新しいコマの ID はランダム (UUID)。**同じ内容を二度投げても重複しない**のは、
 * 史料の中で (IIIF canvas id、無ければ画像 URL) が同じコマを既存として探すから。
 * 既存コマはメタだけ更新し、注記は壊さない。別の史料・別のプロジェクトとは衝突しない。
 *
 * 画像そのものは保存しない。width/height は座標の基準になるので必須。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'editor');
  const body = await readJson(req);
  const sourceId = requireString(body, 'sourceId');

  const source = await ctx.repo.findSource(sourceId);
  if (!source || source.projectId !== id) throw new HttpError(404, '史料が見つかりません');

  const items = body.canvases;
  if (!Array.isArray(items) || items.length === 0) {
    throw new HttpError(400, 'canvases は 1 件以上の配列である必要があります');
  }
  if (items.length > 500) {
    throw new HttpError(400, '一度に登録できるのは 500 コマまでです');
  }

  let created = 0;
  let updated = 0;
  const ids: string[] = [];

  for (const [i, raw] of items.entries()) {
    const c = raw as Record<string, unknown>;
    const imageUrl = typeof c.imageUrl === 'string' ? c.imageUrl : '';
    if (!imageUrl) throw new HttpError(400, `canvases[${i}]: imageUrl は必須です`);
    // 画像の URL は画面でリンクにもなる。`javascript:` などを入れさせない。
    if (!isHttpUrl(imageUrl)) throw new HttpError(400, `canvases[${i}]: imageUrl は http(s) の URL です`);
    if (typeof c.thumbUrl === 'string' && c.thumbUrl && !isHttpUrl(c.thumbUrl)) {
      throw new HttpError(400, `canvases[${i}]: thumbUrl は http(s) の URL です`);
    }
    const width = Number(c.width);
    const height = Number(c.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new HttpError(
        400,
        `canvases[${i}]: width / height は必須です（注記の座標の基準になるため）`,
      );
    }
    const iiifCanvasId = typeof c.iiifCanvasId === 'string' ? c.iiifCanvasId : null;
    const input: CanvasInput = {
      id: uid(),
      sourceId,
      label: typeof c.label === 'string' && c.label ? c.label : String(i + 1),
      sortOrder: Number.isFinite(Number(c.sortOrder)) ? Number(c.sortOrder) : i,
      imageUrl,
      thumbUrl: typeof c.thumbUrl === 'string' ? c.thumbUrl : null,
      thumbData: typeof c.thumbData === 'string' ? c.thumbData : null,
      iiifCanvasId,
      width,
      height,
      // IIIF 配信の原寸 (info.json)。取り込み画面が送る。無ければ null (更新では既存の値を残す)
      iiifWidth: posNum(c.iiifWidth),
      iiifHeight: posNum(c.iiifHeight),
      sha256: typeof c.sha256 === 'string' ? c.sha256 : null,
    };
    const key = iiifCanvasId || imageUrl;
    const existing = await ctx.repo.findCanvasBySourceKey(sourceId, key);
    if (existing) input.id = existing.id;
    let res: { created: boolean };
    try {
      res = await ctx.repo.upsertCanvas(id, input, ctx.user.id);
    } catch (e) {
      // Lost a race with a concurrent request for the same (source, key): the unique index
      // rejected our insert. Look the winner up and update it instead of failing with 500.
      if (existing || !/UNIQUE/i.test(String((e as Error)?.message))) throw e;
      const winner = await ctx.repo.findCanvasBySourceKey(sourceId, key);
      if (!winner) throw e;
      input.id = winner.id;
      res = await ctx.repo.upsertCanvas(id, input, ctx.user.id);
    }
    res.created ? created++ : updated++;
    ids.push(input.id);
  }

  return jsonResponse({ created, updated, ids }, 201);
});

/** 正の有限数ならその数、そうでなければ null。 */
function posNum(v: unknown): number | null {
  const n = Number(v);
  return v != null && Number.isFinite(n) && n > 0 ? n : null;
}
