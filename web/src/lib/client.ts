'use client';

/**
 * ブラウザから /api/v1 を叩く薄いラッパ。
 *
 * 画面も CLI も同じ REST を通る。資格情報だけが違う (画面はセッション Cookie、
 * CLI は API キー)。片方でしか通らない道を作らないための取り決め。
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** 応答の本文 (409 で今の値を返すときなどに使う)。 */
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(method: string, path: string, body?: unknown, base = '/api/v1'): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    // セッション Cookie を送る
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new ApiError(res.status, typeof data.error === 'string' ? data.error : `HTTP ${res.status}`, data);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

/**
 * 頻繁に呼ぶ道 (文字の修正・削除、作業中の札、変更の有無) だけはこちらを使う。
 *
 * 本番では /api/w/ を Hono の小さな Worker (workers/api) が受ける。画面の Worker (Next) を
 * 起こさずに済むので、CPU の上限 (無料枠 10ms) を超えにくい。処理の本体は /api/v1 と共用。
 * その Worker が前に居ないとき (開発サーバ、経路を外して戻したとき) は、
 * Next が /api/w/v1 を /api/v1 に書き換えて答える (next.config.ts)。
 */
export const HOT_API_BASE = '/api/w/v1';

export const hotApi = {
  get: <T>(path: string) => request<T>('GET', path, undefined, HOT_API_BASE),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body, HOT_API_BASE),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body, HOT_API_BASE),
  del: <T>(path: string) => request<T>('DELETE', path, undefined, HOT_API_BASE),
};
