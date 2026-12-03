/**
 * Next's side of server/request-context.ts: the cookies come from `next/headers`, the environment
 * from `process.env` plus the Cloudflare bindings. This is what the server code read directly
 * before step A, so behaviour is unchanged. `cookies()` is called only when cookies are used
 * (as before), so choosing the database does not make a page dynamic.
 *
 * Importing this module registers the provider (a side effect). Every Next entry that reaches
 * session or storage code imports it — lib/api.ts for API routes, the layout and pages, the auth
 * routes and actions. `next-context.guard.test.ts` checks that no entry is missed.
 *
 * The Hono Worker never imports this file (it would pull Next into its bundle).
 * Delete it together with Next (plan step I).
 */

import { cookies } from 'next/headers';

import { setRequestContextProvider, type AppEnv, type CookieJar } from './request-context';

async function cloudflareEnv(): Promise<Record<string, unknown>> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    return getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {
    // Outside Workers (`next build` prerendering, tests): no bindings.
    return {};
  }
}

async function nextCookieJar(): Promise<CookieJar> {
  const jar = await cookies();
  return {
    get: (name) => jar.get(name)?.value,
    set: (name, value, options) => {
      jar.set(name, value, options);
    },
    delete: (name) => {
      jar.delete(name);
    },
  };
}

setRequestContextProvider(async () => {
  const env: AppEnv = { ...process.env, ...(await cloudflareEnv()) };
  return { env, cookies: nextCookieJar };
});

export {};
