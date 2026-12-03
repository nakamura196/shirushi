import { jsonResponse, withOptionalAuth } from '@/lib/api-route';
import { adminUsersView } from '@/lib/views/admin-overview';

/**
 * One row per user for the site-admin overview (site admins only; 404 for everyone else).
 * For the app's own pages only: not in OpenAPI (lib/views/admin-overview.ts).
 *
 *   GET /api/ui/admin/users
 */
export const GET = withOptionalAuth(async (_req, ctx) => jsonResponse(await adminUsersView(ctx.repo, ctx.user)));
