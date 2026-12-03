import { withAuth } from '@/lib/api-route';
import { geoExport } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const GET = withAuth(async (req, ctx, route) => geoExport(req, ctx, (await route.params).id));
