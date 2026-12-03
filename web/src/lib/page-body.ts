/**
 * Shared by the page bodies (`body.tsx` next to each page), which run under Next (server components)
 * and in the SPA (route loaders). A body gets the view data and returns JSX; it must not import server code.
 */

/** Query parameters as Next hands them to a page. The SPA builds the same shape from the URL. */
export type SearchParams = Record<string, string | string[] | undefined>;

export function searchParamsFromUrl(url: URL): SearchParams {
  const out: SearchParams = {};
  for (const [k, v] of url.searchParams) {
    const cur = out[k];
    out[k] = cur === undefined ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
  }
  return out;
}
