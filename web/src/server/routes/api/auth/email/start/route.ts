import { redirect } from '@/server/http';
import { requestContext } from '@/server/request-context';

import { allowEmailSend, clientIp } from '@/auth/email-send-limit';
import { firebaseApiKey, FirebaseAuthError, sendSignInLink } from '@/auth/firebase';
import { loginPath } from '@/auth/login';
import { normalizeEmail } from '@/auth/session';
import { emailAllowed } from '@/config/env';

/** 送ったアドレスと戻り先の控えを持つ時間。Firebase のリンクの有効期限より長くはしない。 */
const PENDING_MAX_AGE = 60 * 60;
/** 同じブラウザから続けて送れない時間。誤操作の連打よけ。1 日の回数の制限は allowEmailSend が見る。 */
const COOLDOWN = 60;

const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge,
});

/**
 * メールのログインリンクを送る (ログイン画面のフォームから POST)。
 *
 * 送ったアドレスは httpOnly の Cookie に控える。リンクを同じブラウザで開けば
 * アドレスを聞き直さずに済み、別の端末で開いた時は聞き直す (DLM の localStorage と同じ役目)。
 */
export async function POST(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  // 他のサイトに置かれたフォームから送らせ、枠を使い切らせるのを防ぐ。
  if (request.headers.get('origin') !== origin) {
    return new Response('Forbidden', { status: 403 });
  }

  const form = await request.formData();
  const locale = String(form.get('locale') ?? '');
  const next = String(form.get('next') ?? '');
  const email = normalizeEmail(String(form.get('email') ?? ''));
  const back = (q: string) => redirect(`${origin}${loginPath(locale)}?${q}`, 303);

  const apiKey = firebaseApiKey();
  if (!apiKey) return back('email_error=disabled');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return back('email_error=invalid_email');
  // 送る前に断る。許可されないアドレスに送ると、1 日 5 通の枠が無駄になる。
  if (!emailAllowed(email)) return back('email_error=domain');

  const jar = await (await requestContext()).cookies();
  if (jar.get('e_sent')) return back('email_error=cooldown');
  if (!(await allowEmailSend({ email, ip: clientIp(request.headers) }))) {
    return back('email_error=limited');
  }

  try {
    await sendSignInLink(apiKey, email, `${origin}/api/auth/callback/email`, locale || 'ja');
  } catch (e) {
    const kind = e instanceof FirebaseAuthError ? e.kind : 'failed';
    console.error('[auth] email link send failed:', e);
    return back(`email_error=${kind}`);
  }

  jar.set('e_email', email, cookieOpts(PENDING_MAX_AGE));
  jar.set('e_locale', locale, cookieOpts(PENDING_MAX_AGE));
  if (next.startsWith('/')) jar.set('e_next', next, cookieOpts(PENDING_MAX_AGE));
  jar.set('e_sent', '1', cookieOpts(COOLDOWN));

  return back(`sent=${encodeURIComponent(email)}`);
}
