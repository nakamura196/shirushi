import { jsonResponse, optionalString, readJson, requireProjectRole, requireString, withAuth } from '@/lib/api-route';
import type { Source } from '@/storage/types';

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');
  return jsonResponse({ sources: await ctx.repo.listSources(id) });
});

/**
 * 史料を作る。`reuse: true` なら同名があれば再利用する
 * (CLI の再インポートで史料が増殖しないように)。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'editor');
  const body = await readJson(req);
  const title = requireString(body, 'title');

  const source =
    body.reuse === true
      ? await ctx.repo.ensureSource(id, title, optionalString(body, 'importedFrom') ?? null)
      : await ctx.repo.createSource({
          projectId: id,
          title,
          sourceUrl: optionalString(body, 'sourceUrl') ?? null,
          sourceType: (optionalString(body, 'sourceType') as Source['sourceType']) ?? 'urls',
          importedFrom: optionalString(body, 'importedFrom') ?? null,
        });
  return jsonResponse({ source }, 201);
});
