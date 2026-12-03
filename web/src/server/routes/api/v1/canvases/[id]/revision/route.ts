import { withAuth } from '@/lib/api-route';
import { canvasRevision } from '@/server/hot';

/** 変更検知。本体は server/hot.ts (Hono の Worker と共用)。 */
export const GET = withAuth(async (req, ctx, route) => canvasRevision(req, ctx, (await route.params).id));
