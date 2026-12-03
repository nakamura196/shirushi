import { withAuth } from '@/lib/api-route';
import { claimKouiPage, releaseKouiPage } from '@/server/hot';

/** 校異の確認の頁の「作業中」の札。本体は server/hot.ts (Hono の Worker と共用)。 */
export const POST = withAuth(async (req, ctx, route) => claimKouiPage(req, ctx, (await route.params).id));

export const DELETE = withAuth(async (req, ctx, route) => releaseKouiPage(req, ctx, (await route.params).id));
