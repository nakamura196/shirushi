import { openApiSpec } from '@/lib/openapi-spec';

/** OpenAPI 3.1 の仕様書 (JSON)。/api-docs が読む。認証は不要 (仕様に秘密は無い)。 */
// 静的化させない。OpenNext のキャッシュに載ると本番で間欠的に 500 になる。
export const dynamic = 'force-dynamic';

export function GET(request: Request): Response {
  const origin = new URL(request.url).origin;
  return new Response(JSON.stringify(openApiSpec(origin), null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
