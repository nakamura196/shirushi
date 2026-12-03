/**
 * Runs web's API route tests (web/src/server/routes/**\/*.test.ts) through this Hono Worker.
 *
 * Those tests call a handler function directly, the way Next does. Here the call is turned into an
 * HTTP request: the handler is looked up in the route table, its path is filled with the params,
 * and the request goes through createApp() (context middleware, routing, headers). The same
 * assertions must hold on both stacks. Plan step B.
 */

import { setRouteDispatcher } from '@/lib/testing/route-harness';

const SECRET = 'route-dispatch-secret-0123456789';

setRouteDispatcher(async (handler, req, params) => {
  // Imported here, not at the top: the test file's vi.mock() (database, session) must be in place
  // before the handlers are loaded, or the Worker would get the real modules.
  const [{ ROUTES }, { createApp }] = await Promise.all([import('@/server/routes/table'), import('./app')]);
  const hit = ROUTES.find((r) => r.mod[req.method] === handler);
  if (!hit) {
    // A few tests call a GET handler with another method, to check the wrapper's own guard
    // (a project key may only read). Over HTTP that request would be a 405 before reaching the
    // handler, so there is nothing to compare: call it directly, as Next would.
    if (ROUTES.some((r) => Object.values(r.mod).includes(handler))) return handler(req, { params: Promise.resolve(params) });
    throw new Error(`handler for ${req.method} is not in the route table`);
  }
  const path = hit.path.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`missing param ${name} for ${hit.path}`);
    return encodeURIComponent(params[name]);
  });
  const src = new URL(req.url);
  const url = new URL(path + src.search, src.origin);
  const body = req.body ? await req.arrayBuffer() : undefined;
  // The tests mock getRepository() and readSession(), so no database or real cookie is needed here.
  return createApp().request(url, { method: req.method, headers: req.headers, body }, { SHIRYO_SESSION_SECRET: SECRET });
});
