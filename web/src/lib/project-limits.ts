/**
 * Limits of the project page, shared by its view (server) and its body (Next and the SPA).
 * Kept apart from lib/views/project.ts so the SPA does not pull that server module in.
 */

/** 史料一覧は 1 ページ 20 件。サムネイルは史料ごとに 1 枚だけ。 */
export const SOURCES_PER_PAGE = 20;
/** 「最近の作業」の人ごとの件数は直近 7 日。読むのは新しい方からこの件数まで (無料枠のため)。 */
export const RECENT_DAYS = 7;
export const RECENT_CAP = 5000;
