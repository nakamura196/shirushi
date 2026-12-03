/**
 * セッション。HMAC 署名した Cookie 1 枚に収める (クライアントには偽造できない)。
 * yoyaku-board の password.ts から署名部分だけを取り出したもの。
 *
 * 保持するのは users.id と世代番号と期限だけ。役割 (owner/editor/viewer) は毎回 DB を引く
 * — Cookie に権限を焼き込むと、権限を外しても本人がログアウトするまで効かない。
 *
 * 期限は署名の内側に入れる。Cookie の maxAge はブラウザへのお願いにすぎず、値を写し取られると
 * 効かない。世代番号は users.session_version と比べる (auth/index.ts の sessionUser)。
 * ログアウトで番号が進むと、それまでに発行した Cookie は全部通らなくなる。
 */

import { requestContext } from '@/server/request-context';

import {
  EMPTY_SESSION,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionSecret,
  signSession,
  verifySessionToken,
  type Session,
} from './session-token';

export type { Session };

// Cookie と鍵は、いまのリクエストの文脈から取る (server/request-context.ts)。
// Next でも Hono でも同じコードが動く。

export async function readSession(): Promise<Session> {
  const { cookies, env } = await requestContext();
  const token = (await cookies()).get(SESSION_COOKIE);
  return token ? (verifySessionToken(token, sessionSecret(env)) ?? EMPTY_SESSION) : EMPTY_SESSION;
}

/** Next では Server Action か Route Handler の中でのみ有効。 */
export async function writeSession(session: Session): Promise<void> {
  const { cookies, env } = await requestContext();
  (await cookies()).set(SESSION_COOKIE, signSession(session, sessionSecret(env)), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
}

export async function clearSession(): Promise<void> {
  const { cookies } = await requestContext();
  (await cookies()).delete(SESSION_COOKIE);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
