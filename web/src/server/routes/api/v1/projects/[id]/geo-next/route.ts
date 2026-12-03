import { withAuth } from '@/lib/api-route';
import { geoNext } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const POST = withAuth(async (req, ctx, route) => geoNext(req, ctx, (await route.params).id));
