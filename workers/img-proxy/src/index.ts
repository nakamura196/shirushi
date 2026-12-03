/**
 * Cloudflare Workers の入口。中継の判断は core.ts にある。ここは Cloudflare のキャッシュを繋ぐだけ。
 */

import { handleProxy, type Env } from "./core";

export type { Env };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cache = caches.default;
    return handleProxy(request, env, {
      match: (key) => cache.match(key),
      put: (key, res) => ctx.waitUntil(cache.put(key, res)),
    });
  },
} satisfies ExportedHandler<Env>;
