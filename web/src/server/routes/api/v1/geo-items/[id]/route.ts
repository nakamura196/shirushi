import { withAuth } from '@/lib/api-route';
import { getGeoItem, patchGeoItem } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const GET = withAuth(async (req, ctx, route) => getGeoItem(req, ctx, (await route.params).id));

export const PATCH = withAuth(async (req, ctx, route) => patchGeoItem(req, ctx, (await route.params).id));
