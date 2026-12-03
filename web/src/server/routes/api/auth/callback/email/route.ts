import { redirect } from '@/server/http';
import { requestContext } from '@/server/request-context';

import {
  extractOobCode,
  firebaseApiKey,
  FirebaseAuthError,
  signInWithLink,
} from '@/auth/firebase';
import { completeLogin, loginPath, safeNext } from '@/auth/login';
import { normalizeEmail } from '@/auth/session';
import { emailAllowed } from '@/config/env';
import { getRepository } from '@/storage';

/**
 * メールのログインリンクの戻り先。
 *
 *   GET  … リンクを開いた時。送ったブラウザなら Cookie のアドレスでそのまま入る。
 *          別の端末なら、アドレスを聞き直す画面へ回す
 *   POST … その画面から、アドレスとリンクの番号を送ってくる
 *
 * 入れたら Google ログインと同じ completeLogin に合流する (招待の受け取りとセッション)。
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const jar = await (await requestContext()).cookies();
  const oobCode = extractOobCode(url);
  const locale = jar.get('e_locale') ?? '';
  if (!oobCode) {
    return redirect(`${url.origin}${loginPath(locale)}?email_error=expired`);
  }

  const email = jar.get('e_email');
  if (!email) {
    // 番号は 1 回しか使えないので、ここでは使わずに画面へ渡すだけ。
    return redirect(
      `${url.origin}${loginPath(locale)}?confirm=${encodeURIComponent(oobCode)}`,
    );
  }
  return finish(url.origin, locale, email, oobCode);
}

export async function POST(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  // 他のサイトから、その人のアカウントで被害者をログインさせる罠を防ぐ。
  if (request.headers.get('origin') !== origin) {
    return new Response('Forbidden', { status: 403 });
  }
  const form = await request.formData();
  const locale = String(form.get('locale') ?? '');
  const email = normalizeEmail(String(form.get('email') ?? ''));
  const oobCode = String(form.get('oobCode') ?? '');
  if (!email || !oobCode) {
    return redirect(`${origin}${loginPath(locale)}?email_error=failed`, 303);
  }
  return finish(origin, locale, email, oobCode);
}

async function finish(
  origin: string,
  locale: string,
  email: string,
  oobCode: string,
): Promise<Response> {
  const jar = await (await requestContext()).cookies();
  const next = jar.get('e_next');
  const fail = (kind: string) =>
    redirect(`${origin}${loginPath(locale)}?email_error=${kind}`, 303);

  const apiKey = firebaseApiKey();
  if (!apiKey) return fail('disabled');

  let verified: { uid: string; email: string };
  try {
    verified = await signInWithLink(apiKey, email, oobCode);
  } catch (e) {
    console.error('[auth] email link sign-in failed:', e);
    return fail(e instanceof FirebaseAuthError ? e.kind : 'failed');
  }

  // 送る前にも見ているが、許可の設定が途中で変わった場合に備えてここでも見る。
  const addr = normalizeEmail(verified.email);
  if (!emailAllowed(addr)) return fail('domain');

  const repo = await getRepository();
  const user = await repo.upsertEmailUser({ firebaseUid: verified.uid, email: addr });
  await completeLogin(repo, user);

  jar.delete('e_email');
  jar.delete('e_next');
  jar.delete('e_locale');

  return redirect(`${origin}${safeNext(next)}`, 303);
}
