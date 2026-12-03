import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';
import { newApiKey, PROJECT_KEY_PREFIX } from '@/lib/apikey';

/**
 * プロジェクトの連携用キー (migrations/0028)。外のシステムがこのプロジェクトを読み取るためのもの。
 * 人ではなくプロジェクトに付くので、発行した人が抜けても止まらない。
 * 使えるのは書き出しの入口 (export, export/rows, export-profiles/…/pages) だけで、読み取り専用。
 *
 * 一覧・発行・失効はプロジェクトの owner だけ。発行と失効は画面からのログイン (セッション) に限る。
 * キーからキーを増やせると、1 本漏れたときに取り消しが追いつかなくなるため (人のキーと同じ)。
 */

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  return jsonResponse({ keys: await ctx.repo.listProjectApiKeys(id) });
});

/** 発行する。**平文はこの応答でしか見られない。** */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  if (ctx.via !== 'session') {
    throw new HttpError(403, '連携用キーの発行は画面からログインして行ってください');
  }
  const body = await readJson(req);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const { key, hash, prefix } = newApiKey(PROJECT_KEY_PREFIX);
  const row = await ctx.repo.createProjectApiKey(id, ctx.user.id, name, prefix, hash);
  return jsonResponse({ key, keyRow: row }, 201);
});

export const DELETE = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  if (ctx.via !== 'session') {
    throw new HttpError(403, '連携用キーの失効は画面からログインして行ってください');
  }
  const keyId = new URL(req.url).searchParams.get('id');
  if (!keyId) throw new HttpError(400, 'id が必要です');
  await ctx.repo.deleteProjectApiKey(id, keyId);
  return jsonResponse({ keys: await ctx.repo.listProjectApiKeys(id) });
});
