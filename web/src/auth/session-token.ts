/**
 * セッション Cookie の署名と検証 (Next に依存しない部分)。
 *
 * Next の画面 (auth/session.ts) と、Hono の API の Worker (workers/api) の両方が使う。
 * 仕組みの説明は auth/session.ts の冒頭にある。
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'shiryo_session';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

export interface Session {
  userId: string | null;
  /** 発行した時点の users.session_version */
  sessionVersion: number;
}

export const EMPTY_SESSION: Session = { userId: null, sessionVersion: 0 };

let warnedNoSecret = false;

/** `env` を渡せば、そこから鍵を読む (Hono の Worker の束縛)。省くと process.env から読む。 */
export function sessionSecret(env: Record<string, unknown> = process.env): string {
  const s = typeof env.SHIRYO_SESSION_SECRET === 'string' ? env.SHIRYO_SESSION_SECRET : undefined;
  if (s && s.length >= 16) return s;

  // 本番では必須。既知の鍵で署名すると誰でもセッションを偽造できる。
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SHIRYO_SESSION_SECRET must be set (>=16 chars)');
  }
  if (!warnedNoSecret) {
    warnedNoSecret = true;
    console.warn('[kuzushiji] SHIRYO_SESSION_SECRET is unset — using an insecure dev key.');
  }
  return 'kuzushiji-dev-insecure-session-secret';
}

const b64url = (buf: Buffer | string): string =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function signSession(session: Session, secret: string = sessionSecret()): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  const payload = b64url(JSON.stringify({ userId: session.userId, v: session.sessionVersion, exp }));
  const sig = b64url(createHmac('sha256', secret).update(payload).digest());
  return `${payload}.${sig}`;
}

/**
 * Cookie の値を確かめて中身を返す。偽造・期限切れ・古い形なら null。
 * `secret` を省くと環境変数から読む (Next)。Worker は鍵を明示して渡す
 * (鍵が無いときに開発用の鍵へ落ちないように)。
 */
export function verifySessionToken(token: string, secret: string = sessionSecret()): Session | null {
  const dot = token.lastIndexOf('.');
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = b64url(createHmac('sha256', secret).update(payload).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
    ) as { userId?: unknown; v?: unknown; exp?: unknown };
    // 世代番号か期限の無いもの (この形になる前に発行した Cookie) は通さない。
    if (typeof parsed.userId !== 'string') return null;
    if (typeof parsed.v !== 'number' || !Number.isInteger(parsed.v)) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    return { userId: parsed.userId, sessionVersion: parsed.v };
  } catch {
    return null;
  }
}

/** 鍵付きのハッシュ。アドレスや IP をそのまま保存せずに、同じ値かどうかだけを見分けるために使う。 */
export function keyedHash(value: string, secret: string = sessionSecret()): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}
