import { withAuth } from '@/lib/api-route';
import { geoProgressOf } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const GET = withAuth(async (req, ctx, route) => geoProgressOf(req, ctx, (await route.params).id));
