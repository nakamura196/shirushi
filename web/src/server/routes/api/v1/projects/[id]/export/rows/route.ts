import { exportRows, needsReadings, profileHeader, type ExportSourceInfo } from '@/domain/exportRows';
import { HttpError, jsonResponse, requireProjectRole, withProjectRead } from '@/lib/api-route';
import { loadExportPage, readExportOptions } from '@/lib/export-page';
import { loadReadings } from '@/lib/readings';

/**
 * 書き出しの形式（プロジェクトの設定 `exportProfiles`）に沿った行を JSON で返す。
 *
 *   GET /api/v1/projects/{id}/export/rows?profile=<形式の id>&after=<canvasId>&limit=50&all=1&approved=1
 *   → { header: string[], rows: (string|number)[][], nextAfter: string | null }
 *
 * 権限と絞り込み（all / approved）は `/export` と同じ。**行の順はカーソル順**:
 * コマ ID の順に、コマの中は字なら読み順、領域なら保存の順。史料の並び・画像の並びとは一致しないので、
 * その順が要るときは `/export?meta=1` を取って受け取る側で並べ直す（画面の Excel はそうしている）。
 * `nextAfter` が null になるまで、返された値を `after` に渡して続ける。行が 0 件のページもありうる。
 * `header` は毎回同じ（全ページで繰り返す）。
 */
export const GET = withProjectRead(async (req, ctx, route) => {
  const { id } = await route.params;
  const { project } = await requireProjectRole(ctx, id, 'viewer');

  const params = new URL(req.url).searchParams;
  const profileId = params.get('profile');
  if (!profileId) throw new HttpError(400, 'profile（形式の id）が必要です');
  const profile = project.exportProfiles?.find((p) => p.id === profileId);
  if (!profile) throw new HttpError(404, '書き出しの形式が見つかりません');

  const readings = needsReadings(profile) ? await loadReadings(req) : {};
  const { items, sources, nextAfter } = await loadExportPage(ctx, id, readExportOptions(params, true));

  const rows = items.flatMap((it) =>
    exportRows(profile, it, (it.sourceId ? (sources[it.sourceId] as ExportSourceInfo | undefined) : undefined) ?? null, project.fields, readings),
  );
  return jsonResponse({ header: profileHeader(profile), rows, nextAfter });
});
