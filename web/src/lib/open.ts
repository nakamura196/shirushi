/**
 * "Open by URL" (anno's /item?manifest=... and the collection view).
 *
 * Server side only; the browser part (fetching canvases the first time a source is opened) is in
 * lib/register-canvases.ts. The routes are thin wrappers over these functions.
 *
 * manifest : personal project (one per user, private) -> source for that manifest (de-duplicated
 *            by URL) -> the canvas to show. Canvases are written by the browser on first open,
 *            because their size and hash are measured there (lib/register-canvases.ts).
 * collection: a project for the collection (one per user and URL, private) -> one source per
 *            manifest, created from the listing only. No manifest is fetched and no canvas is
 *            written, so a large collection costs rows in proportion to its listing, not its pages.
 */

import { isHttpUrl } from '@/domain/metadata';
import { flattenIiifCollection, iiifLabel, parseIiifCollection } from '@/inference/iiif';
import type { Project, Repository, Source, User } from '@/storage/types';

import { HttpError } from './api-core';
import { fetchIiifJson } from './metadata';

type FetchJson = (url: string) => Promise<unknown>;

export interface OpenManifestResult {
  project: { id: string; title: string };
  source: { id: string; title: string; nCanvases: number };
  /** The canvas to show. Null while the source has no canvases yet (`needsCanvases`). */
  canvasId: string | null;
  /** False when `canvas` was given but is not in the source (the first canvas is returned). */
  canvasFound: boolean;
  needsCanvases: boolean;
}

export interface OpenCollectionResult {
  project: { id: string; title: string };
  /** Manifests listed by the collection (after flattening). */
  sources: number;
  /** Sources created by this call (0 when everything existed). */
  created: number;
  /** A limit cut the listing short, or a sub-collection could not be read. */
  truncated: boolean;
}

function requireHttpUrl(url: string, what: string): string {
  const u = url.trim();
  if (!isHttpUrl(u)) throw new HttpError(400, `${what} は http(s) の URL です`);
  return u;
}

export async function openManifest(
  repo: Repository,
  user: User,
  input: { manifest: string; canvas?: string | null },
  fetchJson: FetchJson = fetchIiifJson,
): Promise<OpenManifestResult> {
  const manifest = requireHttpUrl(input.manifest, 'manifest');
  const project = await repo.getOrCreatePersonalProject(user.id);

  let source: Source | undefined = (await repo.listSources(project.id)).find((s) => s.sourceUrl === manifest);
  if (!source) {
    // Only a new source needs the manifest's label; an unreachable manifest fails here, before anything is written.
    const label = iiifLabel(await fetchJson(manifest));
    [source] = await repo.ensureSourcesByUrl(project.id, [{ url: manifest, title: label || manifest }]);
  }

  const canvases = await repo.listCanvases(source.id);
  const wanted = input.canvas ? canvases.find((c) => c.iiifCanvasId === input.canvas) : undefined;
  const target = wanted ?? canvases[0] ?? null;
  return {
    project: { id: project.id, title: project.title },
    source: { id: source.id, title: source.title, nCanvases: canvases.length },
    canvasId: target?.id ?? null,
    canvasFound: input.canvas ? Boolean(wanted) : true,
    needsCanvases: canvases.length === 0,
  };
}

/** Lists a collection's manifests into `projectId` as empty sources. Writes only the missing ones. */
export async function syncCollectionSources(
  repo: Repository,
  projectId: string,
  collectionUrl: string,
  fetchJson: FetchJson = fetchIiifJson,
  json?: unknown,
): Promise<{ label: string; sources: number; created: number; truncated: boolean }> {
  const root = json ?? (await fetchJson(collectionUrl));
  const flat = await flattenIiifCollection(collectionUrl, root, fetchJson);
  if (!flat) throw new HttpError(400, 'IIIF Collection として読めません');
  const before = new Set((await repo.listSources(projectId)).map((s) => s.sourceUrl));
  const sources = await repo.ensureSourcesByUrl(
    projectId,
    flat.manifests.map((m) => ({ url: m.url, title: m.label || m.url })),
  );
  const created = new Set(sources.filter((s) => !before.has(s.sourceUrl)).map((s) => s.id)).size;
  return { label: flat.label, sources: sources.length, created, truncated: flat.truncated };
}

export async function openCollection(
  repo: Repository,
  user: User,
  input: { collection: string },
  fetchJson: FetchJson = fetchIiifJson,
): Promise<OpenCollectionResult> {
  const url = requireHttpUrl(input.collection, 'collection');
  const root = await fetchJson(url);
  // Check before creating the project, so a URL that is not a collection leaves nothing behind.
  if (!parseIiifCollection(root)) throw new HttpError(400, 'IIIF Collection として読めません');
  const label = iiifLabel(root);
  const project: Project = await repo.getOrCreateCollectionProject(user.id, url, label || url);
  const r = await syncCollectionSources(repo, project.id, url, fetchJson, root);
  return {
    project: { id: project.id, title: project.title },
    sources: r.sources,
    created: r.created,
    truncated: r.truncated,
  };
}
