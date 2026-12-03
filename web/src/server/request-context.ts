/**
 * The current request's cookies and environment, without depending on Next.
 *
 * Server code (auth/session.ts, storage/index.ts, lib/readings.ts) used to read these from
 * `next/headers` and `getCloudflareContext()`. That tied it to Next, so the Hono Worker could not
 * run it. Now it asks `requestContext()`, and each host supplies the answer:
 *
 *   - Hono (workers/api): wraps every request in `runWithRequestContext()` (AsyncLocalStorage).
 *   - Next: registers a provider once (server/next-context.ts) that reads `cookies()` and the
 *     Cloudflare bindings, exactly as the code did before.
 *
 * An explicit context always wins over the provider. With neither, the call throws: silently
 * falling back to some default (a dev secret, a stale database) is the failure we want to avoid.
 *
 * Plan: docs/design/vite-spa-migration.md, step A.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

import type { D1Database } from '@cloudflare/workers-types';

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  path?: string;
  maxAge?: number;
}

export interface CookieJar {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieOptions): void;
  delete(name: string): void;
}

type Fetcher = { fetch(input: Request | string | URL): Promise<Response> };

/** What server code may read from the environment. Plain strings come from vars and secrets. */
export interface AppEnv {
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  /** D1 binding. Production uses Turso; D1 is for local dev only. */
  DB?: D1Database;
  /** Static-assets binding (Workers). */
  ASSETS?: Fetcher;
  SHIRYO_SESSION_SECRET?: string;
  SHIRYO_COUNT_WRITES?: string;
  [key: string]: unknown;
}

export interface RequestContext {
  env: AppEnv;
  /**
   * Async and lazy on purpose: Next treats reading cookies as "this page is dynamic", so code that
   * only needs `env` (choosing the database) must not touch them.
   */
  cookies(): Promise<CookieJar>;
}

const storage = new AsyncLocalStorage<RequestContext>();
let provider: (() => Promise<RequestContext>) | null = null;

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** Used by Next only. Hono passes the context explicitly instead. */
export function setRequestContextProvider(p: (() => Promise<RequestContext>) | null): void {
  provider = p;
}

export async function requestContext(): Promise<RequestContext> {
  const ctx = storage.getStore();
  if (ctx) return ctx;
  if (provider) return provider();
  throw new Error('No request context: wrap the request in runWithRequestContext()');
}

/**
 * A cookie jar over a web-standard Request. Changes are collected and written onto the response
 * with `applyTo()` (Hono, tests). Reads see the changes made earlier in the same request.
 */
export function cookieJarFromRequest(request: Request): CookieJar & { applyTo(headers: Headers): void } {
  const values = parseCookieHeader(request.headers.get('cookie'));
  const out = new Map<string, string>();
  return {
    get: (name) => values.get(name),
    set(name, value, options = {}) {
      values.set(name, value);
      out.set(name, serializeCookie(name, value, options));
    },
    delete(name) {
      values.delete(name);
      // Same attributes Next uses when deleting: empty value, expired, root path.
      out.set(name, serializeCookie(name, '', { path: '/', maxAge: 0 }));
    },
    applyTo(headers) {
      for (const v of out.values()) headers.append('Set-Cookie', v);
    },
  };
}

export function parseCookieHeader(header: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || map.has(name)) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      map.set(name, decodeURIComponent(raw));
    } catch {
      map.set(name, raw);
    }
  }
  return map;
}

export function serializeCookie(name: string, value: string, o: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (o.path) parts.push(`Path=${o.path}`);
  if (o.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.floor(o.maxAge)}`);
    if (o.maxAge <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (o.httpOnly) parts.push('HttpOnly');
  if (o.secure) parts.push('Secure');
  if (o.sameSite) parts.push(`SameSite=${o.sameSite[0].toUpperCase()}${o.sameSite.slice(1)}`);
  return parts.join('; ');
}
