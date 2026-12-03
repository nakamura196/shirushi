import { withAuth } from '@/lib/api-route';
import { claimGeoItem, releaseGeoItem } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const POST = withAuth(async (req, ctx, route) => claimGeoItem(req, ctx, (await route.params).id));

export const DELETE = withAuth(async (req, ctx, route) => releaseGeoItem(req, ctx, (await route.params).id));
