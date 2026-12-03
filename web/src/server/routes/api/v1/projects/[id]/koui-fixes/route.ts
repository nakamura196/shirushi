import { fixesTsv } from '@/domain/koui-stats';
import { requireProjectRole, withAuth } from '@/lib/api-route';

/**
 * 校異の確認で読みを変えた行を、直しの表 (transcription_fixes.tsv) の書式で返す。
 *   GET /api/v1/projects/{id}/koui-fixes      … TSV (ダウンロード)
 * 読むのは確かめた行 (provenance の索引) のうち読みの変わったものだけ。
 */
export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'editor');
  const rows = await ctx.repo.kouiFixes(id);
  return new Response(fixesTsv(rows), {
    headers: {
      'Content-Type': 'text/tab-separated-values; charset=utf-8',
      'Content-Disposition': `attachment; filename="koui-fixes-${new Date().toISOString().slice(0, 10)}.tsv"`,
      'Cache-Control': 'no-store',
    },
  });
});
