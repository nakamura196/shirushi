import type { SearchParams } from '@/lib/page-body';
import { GeoClient } from './GeoClient';

/**
 * /geo-items/{id}: the item screen of the place-point review. No server data: the screen reads the item
 * and the list from /api/v1 in the browser (as the open page does), so the SPA route and the Next page share this.
 */
export function GeoItemPageBody({ id }: { id: string; locale: string; searchParams: SearchParams }) {
  return <GeoClient itemId={id} />;
}
