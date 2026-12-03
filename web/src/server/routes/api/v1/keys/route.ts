import { HttpError, jsonResponse, readJson, withAuth } from '@/lib/api-route';
import { newApiKey } from '@/lib/apikey';

/** 自分の API キー一覧 (平文は返らない。接頭辞と作成日時だけ)。 */
export const GET = withAuth(async (_req, ctx) => {
  return jsonResponse({ keys: await ctx.repo.listApiKeys(ctx.user.id) });
});

/**
 * API キーを発行する。**平文はこの応答でしか見られない。**
 *
 * キーの発行自体は API キーでは行えない (セッションのみ)。キーからキーを増やせると、
 * 1 本漏れた時に取り消しが追いつかなくなるため。
 */
export const POST = withAuth(async (req, ctx) => {
  if (ctx.via !== 'session') {
    throw new HttpError(403, 'API キーの発行は画面からログインして行ってください');
  }
  const body = await readJson(req);
  const name = typeof body.name === 'string' ? body.name : '';
  const { key, hash, prefix } = newApiKey();
  const row = await ctx.repo.createApiKey(ctx.user.id, name, prefix, hash);
  return jsonResponse({ key, keyRow: row }, 201);
});

export const DELETE = withAuth(async (req, ctx) => {
  if (ctx.via !== 'session') {
    throw new HttpError(403, 'API キーの削除は画面からログインして行ってください');
  }
  const id = new URL(req.url).searchParams.get('id');
  if (!id) throw new HttpError(400, 'id が必要です');
  await ctx.repo.deleteApiKey(ctx.user.id, id);
  return jsonResponse({ keys: await ctx.repo.listApiKeys(ctx.user.id) });
});
