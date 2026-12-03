import { withAuth } from '@/lib/api-route';
import { importGeoItems, listGeoItems } from '@/server/geo';

/** Place-point review (workflow 'geo'); the logic is in server/geo.ts. */
export const POST = withAuth(async (req, ctx, route) => importGeoItems(req, ctx, (await route.params).id));

export const GET = withAuth(async (req, ctx, route) => listGeoItems(req, ctx, (await route.params).id));
