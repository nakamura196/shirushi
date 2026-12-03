import { redirect } from '@/server/http';
import { requestContext } from '@/server/request-context';

import { getRepository } from '@/storage';
import { completeLogin, safeNext } from '@/auth/login';
import { normalizeEmail } from '@/auth/session';
import { emailAllowed } from '@/config/env';

/** JWT のペイロードを取り出す (署名検証はしない — 下の注記を参照)。 */
function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1] ?? '';
  const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  return JSON.parse(json) as Record<string, unknown>;
}

/**
 * Google OIDC のコールバック。state を検証し、コードをトークンに交換して、
 * users を upsert してからセッションに id を記録する。
 *
 * id_token は Google のトークンエンドポイントから TLS 越しに直接受け取ったもの
 * (ブラウザを経由しないサーバ間通信) なので、Google の案内どおり JWKS による
 * 署名検証なしで信頼してよい。それでも aud と email_verified は念のため確認する。
 *
 * ログイン直後に claimInvites を呼ぶのがこの版の要点 (completeLogin の中)。Firestore 版では
 * 「招待された本人はまだプロジェクトを読めない」ため、読まずに書く操作の
 * 整合性をルールで検証する必要があったが、サーバがあるなら 1 行で済む。
 */
export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  const jar = await (await requestContext()).cookies();
  const expectedState = jar.get('g_state');
  const next = jar.get('g_next');
  jar.delete('g_state');
  jar.delete('g_next');

  /**
   * 失敗の理由をクエリに載せる。以前は理由なしで一律 `?login_error=google` に
   * 戻していたため、原因の切り分けができなかった。詳細はサーバログにも出す。
   */
  const fail = (reason: string, detail?: unknown) => {
    console.error(`[auth] google callback failed: ${reason}`, detail ?? '');
    return redirect(`${origin}/?login_error=${encodeURIComponent(reason)}`);
  };

  if (!code) return fail('no_code');
  if (!state || !expectedState) return fail('no_state');
  if (state !== expectedState) return fail('state_mismatch');

  const clientId = process.env.SHIRYO_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.SHIRYO_GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return new Response('Google sign-in is not configured', { status: 500 });
  }
  /**
   * `op://...` のまま渡ってきた = `op run` を通さずに起動している。
   * ここで気付かないと「Google 側が拒否した」ようにしか見えず、原因が分からない。
   */
  if (clientSecret.startsWith('op://') || clientId.startsWith('op://')) {
    return new Response(
      'Google の認証情報が op:// 参照のまま解決されていません。\n' +
        '`npm run dev` (= op run 経由) で起動し直してください。',
      { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    );
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${origin}/api/auth/callback/google`,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) return fail('token_exchange_failed', await tokenRes.text());

  const tokens = (await tokenRes.json()) as { id_token?: string };
  if (!tokens.id_token) return fail('no_id_token');

  const claims = decodeJwtPayload(tokens.id_token) as {
    aud?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    name?: string;
    picture?: string;
  };
  if (claims.aud !== clientId) return fail('aud_mismatch');
  if (!claims.sub) return fail('no_sub');
  if (!claims.email) return fail('no_email');
  // 確認済みと明示されていないアドレスは信用しない (招待の受け取りはアドレスで決まるため)。
  if (claims.email_verified !== true && claims.email_verified !== 'true') return fail('email_not_verified');

  const email = normalizeEmail(claims.email);
  // 所属を限定する設定 (SHIRYO_ALLOWED_EMAIL_DOMAINS)。以前は読み込むだけで確かめていなかった。
  if (!emailAllowed(email)) return fail('domain');

  const repo = await getRepository();
  // 同一性は sub で見る。メールアドレスは変わりうるため。
  const user = await repo.upsertGoogleUser({
    googleSub: claims.sub,
    email,
    name: claims.name || email,
    picture: claims.picture ?? null,
  });

  // このアドレス宛の招待の受け取りとセッション。メールのリンクと共通。
  await completeLogin(repo, user);

  return redirect(`${origin}${safeNext(next)}`);
}
