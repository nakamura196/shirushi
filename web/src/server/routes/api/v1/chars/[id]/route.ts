import { withAuth } from '@/lib/api-route';
import { deleteChar, patchChar } from '@/server/hot';

/** 文字 1 件の修正・削除。本体は server/hot.ts (Hono の Worker と共用)。 */
export const PATCH = withAuth(async (req, ctx, route) => patchChar(req, ctx, (await route.params).id));

export const DELETE = withAuth(async (req, ctx, route) => deleteChar(req, ctx, (await route.params).id));
