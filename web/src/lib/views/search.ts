/**
 * The search page (/projects/:id/search). **The Next page and GET /api/ui/projects/:id/search call the same function.**
 *
 * The search itself runs in the client against /api/v1/projects/:id/search; this is only what the
 * page loads: the sources to filter by, and the initial filter from the query string.
 */

import type { Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface SearchInitial {
  q: string;
  kind: 'char' | 'kao';
  provenance: string;
  source: string;
  approved: boolean;
}

type Raw = Record<string, string | string[] | undefined>;

/** The query parameters that set the initial filter (shared by the page and the route). */
export function parseSearchInitial(sp: Raw): SearchInitial {
  const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? '';
  return {
    q: one(sp.q) || one(sp.text),
    kind: one(sp.kind) === 'kao' ? 'kao' : 'char',
    provenance: one(sp.provenance),
    source: one(sp.source),
    approved: one(sp.approved) === '1',
  };
}

export interface SearchView {
  viewer: ViewerFlags;
  project: Project;
  sources: { id: string; title: string }[];
  initial: SearchInitial;
}

export async function searchView(a: ViewAccess, sp: Raw): Promise<SearchView> {
  const sources = await a.repo.listSources(a.project.id);
  return {
    viewer: viewerFlags(a),
    project: a.project,
    sources: sources.map((s) => ({ id: s.id, title: s.title })),
    initial: parseSearchInitial(sp),
  };
}
