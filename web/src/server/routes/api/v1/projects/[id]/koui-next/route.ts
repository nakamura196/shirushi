import { HttpError, jsonResponse, optionalString, readJson, requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * 「続きから始める」。押した瞬間に次の空いている頁を選び、札を取ってから返す (migrations/0023)。
 *   POST { sourceId? } → { canvasId: string | null }   (sourceId を渡すと、その帖の中だけで選ぶ)   (null = 確かめていない頁が残っていない、または全部が作業中)
 *
 * 入口を開いた時点で行き先を決めると、同じ時刻に入口を開いた人が同じ頁に集まる。札は 1 文で取るので、
 * 2 人が同時に押しても札を取れるのは 1 人だけで、もう 1 人は次の空いている頁へ回る。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project } = await requireProjectRole(ctx, id, 'editor');
  if (project.workflow !== 'koui') throw new HttpError(400, '校異の確認のプロジェクトではありません');
  const body = await readJson(req).catch(() => ({}));
  const b = body as Record<string, unknown>;
  // { after, preview? }: 同じ帖で `after` の次の頁を選ぶ。preview は札を取らない下見 (完了の画面の表示用)。
  const after = optionalString(b, 'after') ?? null;
  if (after) {
    const r = await ctx.repo.nextKouiPageInVolume(id, ctx.user.id, after, b.preview !== true);
    if (!r) throw new HttpError(404, '頁が見つかりません');
    return jsonResponse(r);
  }
  const sourceId = optionalString(body as Record<string, unknown>, 'sourceId') ?? null;
  if (sourceId) {
    const s = await ctx.repo.findSource(sourceId);
    if (!s || s.projectId !== id) throw new HttpError(404, '帖が見つかりません');
  }
  return jsonResponse({ canvasId: await ctx.repo.startNextKouiPage(id, ctx.user.id, sourceId) });
});
