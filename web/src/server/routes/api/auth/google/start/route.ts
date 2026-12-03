import { redirect } from '@/server/http';
import { requestContext } from '@/server/request-context';

/**
 * Google ログインの開始 (OpenID Connect の認可コードフロー)。
 * ランダムな state を短命 Cookie に置いてからリダイレクトし、コールバック側で
 * CSRF を検出できるようにする。yoyaku-board の実装をそのまま流用している。
 */
export async function GET(request: Request): Promise<Response> {
  const clientId = process.env.SHIRYO_GOOGLE_CLIENT_ID;
  if (!clientId) return new Response('Google sign-in is not configured', { status: 500 });

  const url = new URL(request.url);
  const origin = url.origin;
  const state = crypto.randomUUID();
  // ログイン後に戻る先。招待リンクから来た時に元の場所へ戻すために使う。
  const next = url.searchParams.get('next') ?? '';

  const jar = await (await requestContext()).cookies();
  jar.set('g_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  if (next.startsWith('/')) {
    jar.set('g_next', next, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 600,
    });
  }

  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.searchParams.set('client_id', clientId);
  auth.searchParams.set('redirect_uri', `${origin}/api/auth/callback/google`);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', 'openid email profile');
  auth.searchParams.set('state', state);
  auth.searchParams.set('access_type', 'online');
  auth.searchParams.set('prompt', 'select_account');

  return redirect(auth.toString());
}
