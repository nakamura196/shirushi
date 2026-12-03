import { jsonResponse, requireCanvasRole, withAuth } from '@/lib/api-route';
import { hideUserNames } from '@/lib/worker-names';
import { canSeeMembers } from '@/domain/access';

/**
 * このコマの編集履歴 (docs/COLLABORATION.md §1)。
 *
 * activity は初版から `before_json` / `after_json` を持っていたが、**読み出す口が
 * 無かった**。差分表示に必要なデータは既に溜まっているので、ここは出すだけ。
 *
 *   GET /api/v1/canvases/{id}/activity?limit=50&before=<id>&ref=<注記の id>
 *
 * `ref` を付けると、そのコマの注記 1 件 (枠・文字) の履歴だけを返す。
 *
 * 閲覧権限があれば読める。誰がどう直したかは、このプロジェクトでは
 * 監査ログではなく校訂の根拠なので、viewer にも見えるべきものとして扱う。
 * ただし公開プロジェクトのメンバー外の人には、直した内容だけを見せ、名前は伏せる。
 */
export const GET = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'viewer');

  const params = new URL(req.url).searchParams;
  const limit = Math.min(Number(params.get('limit') ?? 50) || 50, 200);
  const beforeRaw = params.get('before');
  const before = beforeRaw ? Number(beforeRaw) : null;

  const page = await ctx.repo.listActivityPage(
    canvas.projectId,
    id,
    limit,
    Number.isFinite(before) ? before : null,
    params.get('ref') || null,
  );
  return jsonResponse({
    ...page,
    entries: hideUserNames(page.entries, canSeeMembers(role, ctx.user?.isAdmin)),
  });
});
