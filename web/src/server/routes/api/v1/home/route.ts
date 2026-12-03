import { jsonResponse, withOptionalAuth } from '@/lib/api-route';
import { homeView } from '@/lib/home-view';

/**
 * トップページと同じ中身 (お知らせ・公開プロジェクト)。**未ログインでも読める。**
 *
 *   GET /api/v1/home
 */
export const GET = withOptionalAuth(async (_req, ctx) => {
  return jsonResponse(await homeView(ctx.repo, ctx.user));
});
