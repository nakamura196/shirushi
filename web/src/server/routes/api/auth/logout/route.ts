import { logout } from '@/auth';

/**
 * Log out: revoke the user's sessions and clear the cookie (the same `logout()` as the Next server action).
 * The SPA's header calls it; Next's header still uses the server action until stage 1 is switched.
 *
 *   POST /api/auth/logout → 204
 */
export async function POST(request: Request): Promise<Response> {
  // 他のサイトから送らせて、黙ってログアウトさせるのを防ぐ。
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return new Response('Forbidden', { status: 403 });
  }
  await logout();
  return new Response(null, { status: 204 });
}
