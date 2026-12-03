import { jsonResponse, withOptionalAuth } from '@/lib/api-route';
import { adminProjectsView } from '@/lib/views/admin-overview';

/**
 * One row per project for the site-admin overview (site admins only; 404 for everyone else).
 * For the app's own pages only: not in OpenAPI (lib/views/admin-overview.ts).
 *
 *   GET /api/ui/admin/projects
 */
export const GET = withOptionalAuth(async (_req, ctx) => jsonResponse(await adminProjectsView(ctx.repo, ctx.user)));
