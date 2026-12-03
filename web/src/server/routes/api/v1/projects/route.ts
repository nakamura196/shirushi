import { HttpError, jsonResponse, readJson, requireString, withAuth } from '@/lib/api-route';
import { listProjectsView } from '@/lib/projects-view';

/**
 * 自分が参加しているプロジェクトの一覧。画面の /projects と同じ中身
 * (コマ数・文字数・未読数・最新の作業)。
 *
 *   GET /api/v1/projects             … 参加しているもの
 *   GET /api/v1/projects?scope=all   … 管理者のみ。参加していないものを `others` に足す
 */
export const GET = withAuth(async (req, ctx) => {
  const scope = new URL(req.url).searchParams.get('scope');
  if (scope === 'all' && !ctx.user.isAdmin) throw new HttpError(403, 'scope=all は管理者だけが使えます');
  return jsonResponse(await listProjectsView(ctx.repo, ctx.user, { includeOthers: scope === 'all' }));
});

/** プロジェクトを作る。作成者が owner になる。 */
export const POST = withAuth(async (req, ctx) => {
  const body = await readJson(req);
  const title = requireString(body, 'title');
  const description = typeof body.description === 'string' ? body.description : '';
  const project = await ctx.repo.createProject(ctx.user.id, title, description);
  return jsonResponse({ project }, 201);
});
