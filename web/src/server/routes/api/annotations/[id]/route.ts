import { apiError } from '@/lib/api-route';
import { LEGACY_GONE_MESSAGE } from '@/domain/legacyAnnotations';

/** anno's per-annotation endpoints (GET/PUT/DELETE). Gone: use /api/v1. See ../route.ts. */
const gone = async () => apiError(410, LEGACY_GONE_MESSAGE, { api: '/api/v1' });

export const GET = gone;
export const PUT = gone;
export const PATCH = gone;
export const DELETE = gone;
