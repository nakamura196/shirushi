/**
 * 旧ドメインからの転送。2026-10-04 に shiryo-studio.ldas.jp → anno-studio.ldas.jp に、
 * 2026-11-16 に名前を Shirushi に改めて shirushi.ldas.jp に移した (旧ドメインは 2 つとも転送元)。
 *
 * 旧ドメインも同じ Worker に付けたまま (wrangler.jsonc の routes)、ここで新ドメインの
 * **同じパス・同じクエリ**へ転送する。招待メールや論文に書かれた古いリンクを生かすため。
 *
 * 転送元は SHIRYO_LEGACY_HOSTS (カンマ区切り)、転送先は SHIRYO_SITE_URL。
 * どちらかが空なら何もしない (ローカルや workers.dev のプレビューを巻き込まない)。
 */
export function legacyRedirect(url: URL, env: NodeJS.ProcessEnv = process.env): string | null {
  const site = env.SHIRYO_SITE_URL?.trim();
  const legacy = (env.SHIRYO_LEGACY_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!site || !legacy.includes(url.hostname.toLowerCase())) return null;

  const target = new URL(url.pathname + url.search, site);
  // 転送先が自分自身なら転送しない (設定の取り違えで無限に転送し続けないように)。
  if (target.host === url.host) return null;
  return target.toString();
}
