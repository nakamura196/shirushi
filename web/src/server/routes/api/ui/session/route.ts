import { jsonResponse, withOptionalAuth } from '@/lib/api-route';
import { sessionView } from '@/lib/views/session';

/**
 * Who is signed in (the shared header and the login page), lib/views/session.ts.
 * Anonymous is allowed: 200 with `user: null`.
 * For the app's own pages only: not in OpenAPI.
 *
 *   GET /api/ui/session
 */
export const GET = withOptionalAuth(async (_req, ctx) => {
  return jsonResponse(await sessionView(ctx.user, async () => ctx.repo));
});
