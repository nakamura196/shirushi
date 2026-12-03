/**
 * Web-standard response helpers shared by the Next routes and the Hono Worker.
 */

/**
 * A redirect with mutable headers. `Response.redirect()` returns immutable headers, and the Hono
 * Worker appends `Set-Cookie` after the handler returns (server/request-context.ts `applyTo`).
 * The default 307 matches `NextResponse.redirect()`.
 */
export function redirect(url: string, status = 307): Response {
  return new Response(null, { status, headers: { Location: url } });
}
