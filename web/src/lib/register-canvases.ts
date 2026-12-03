'use client';

/**
 * Registering canvases (コマ) from the browser. The one path used by "コマを追加" and by opening
 * a manifest / a collection's source for the first time (/open).
 *
 * The image is not stored. Each image is fetched once here to measure
 *   - width / height (the base of annotation coordinates, so required),
 *   - sha256 (to notice a later replacement),
 *   - a small thumbnail data URI (so lists survive a dead link),
 * and only that metadata goes to the server (POST /projects/{id}/canvases, ids derived there as
 * sha256(iiif_canvas_id || image_url)). Nothing here derives canvas ids.
 */

import { ImageFetchError, isLargeImage, probeImage, probeLargeIiifImage } from '@/inference/image';
import { iiifInfo, parseIiif, type IiifPage } from '@/inference/iiif';
import { api } from '@/lib/client';

export type CanvasRow = { label: string; imageUrl: string; thumbUrl?: string | null; iiifCanvasId?: string | null };
export type RegisterFailure = { url: string; reason: string };

export function rowsFromPages(pages: IiifPage[]): CanvasRow[] {
  return pages.map((p, i) => ({ label: p.label || String(i + 1), imageUrl: p.imageUrl, thumbUrl: p.thumbUrl, iiifCanvasId: p.id }));
}

/** The API takes at most 500 canvases per request. */
const BATCH = 500;

/**
 * Probes `rows` (a few at a time) and registers them under `sourceId`, keeping the row order as
 * `sortOrder`. `first` (an index) is probed first, so a caller that only needs one canvas ready
 * does not wait behind the rest. Returns the failures; a failed row is simply not registered.
 */
export async function registerCanvases(
  projectId: string,
  sourceId: string,
  rows: CanvasRow[],
  opts: { onProgress?: (done: number, total: number) => void; concurrency?: number } = {},
): Promise<RegisterFailure[]> {
  const failed: RegisterFailure[] = [];
  const payload: (Record<string, unknown> | null)[] = rows.map(() => null);
  let done = 0;
  let next = 0;
  opts.onProgress?.(0, rows.length);

  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const r = rows[i];
      try {
        // The full size comes from info.json: `full/full` can be smaller than the original (7360 -> 5000).
        // Read info.json first: a very large image (e.g. a 50,000 px map) is never downloaded
        // whole. It is registered at its native size, so canvas pixels = server pixels.
        const full = await iiifInfo(r.imageUrl);
        const meta =
          full && isLargeImage(full) ? await probeLargeIiifImage(r.imageUrl, full) : await probeImage(r.imageUrl);
        payload[i] = {
          label: r.label,
          sortOrder: i,
          imageUrl: r.imageUrl,
          thumbUrl: r.thumbUrl ?? null,
          thumbData: meta.thumbData,
          iiifCanvasId: r.iiifCanvasId ?? null,
          width: meta.width,
          height: meta.height,
          iiifWidth: full?.width ?? null,
          iiifHeight: full?.height ?? null,
          sha256: meta.sha256,
        };
      } catch (e) {
        failed.push({
          url: r.imageUrl,
          reason: e instanceof ImageFetchError || e instanceof Error ? e.message : '不明なエラー',
        });
      }
      opts.onProgress?.(++done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));

  const ok = payload.filter((p): p is Record<string, unknown> => p !== null);
  for (let i = 0; i < ok.length; i += BATCH) {
    await api.post(`/projects/${projectId}/canvases`, { sourceId, canvases: ok.slice(i, i + BATCH) });
  }
  return failed;
}

/**
 * Fetches a manifest in the browser and registers its canvases under an (empty) source.
 * Also imports the manifest's metadata; **that failing does not fail the load** (canvases are in,
 * metadata can be imported again later).
 */
export async function loadManifestCanvases(
  projectId: string,
  sourceId: string,
  manifestUrl: string,
  onProgress?: (done: number, total: number) => void,
): Promise<RegisterFailure[]> {
  const res = await fetch(manifestUrl, { mode: 'cors' });
  if (!res.ok) throw new Error(`マニフェストを取得できませんでした (HTTP ${res.status})`);
  const doc = parseIiif(await res.json());
  if (!doc || doc.pages.length === 0) {
    throw new Error('IIIF マニフェストとして解釈できませんでした。Presentation API v2 / v3 のマニフェストか確かめてください。');
  }
  const failures = await registerCanvases(projectId, sourceId, rowsFromPages(doc.pages), { onProgress });
  await api.post(`/sources/${sourceId}/metadata/iiif`, {}).catch((e) => {
    console.warn('[register] 書誌の取り込みに失敗', e);
  });
  return failures;
}
