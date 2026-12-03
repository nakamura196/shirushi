import type { ReadingTable } from '@/domain/exportRows';
import { requestContext } from '@/server/request-context';

/**
 * 静的ファイルを取りに行く先。Cloudflare Workers では ASSETS の束縛 (binding) を使う。
 *
 * **自分の公開 URL に fetch しない。** Workers が自分の独自ドメインへ fetch すると、
 * Cloudflare に 522 で断られる (2026-11-13、本番の export-profiles/…/pages が 500 になった)。
 * Workers の外 (next dev・テスト) には束縛が無いので、そのときだけ URL へ fetch する。
 */
async function assetFetcher() {
  try {
    return (await requestContext()).env.ASSETS ?? null;
  } catch {
    return null;
  }
}

/** 親字 → 音訓・大漢和の表。音読み・訓読み・大漢和の列がある形式のときだけ、自分の配信元から読む。 */
let readingsCache: Promise<ReadingTable> | null = null;
export function loadReadings(req: Request): Promise<ReadingTable> {
  readingsCache ??= (async () => {
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
    const url = new URL(`${base}/data/unihan-jiten.json`, req.url);
    const assets = await assetFetcher();
    const res = assets ? await assets.fetch(url) : await fetch(url);
    if (!res.ok) throw new Error(`unihan-jiten.json: ${res.status}`);
    return ((await res.json()) as { chars: ReadingTable }).chars;
  })().catch((e) => {
    readingsCache = null;
    throw e;
  });
  return readingsCache;
}
