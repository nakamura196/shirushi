import { jsonResponse, withAuth } from '@/lib/api-route';
import { accountView } from '@/lib/account-view';

/**
 * 自分のアカウント。画面の /account と同じ中身 (本人の情報・API キー一覧)。
 * API キーで叩けば「このキーが誰のものか」を確かめられる。
 *
 *   GET /api/v1/me
 */
export const GET = withAuth(async (_req, ctx) => {
  return jsonResponse(await accountView(ctx.repo, ctx.user));
});
