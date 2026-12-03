/**
 * Manifest prefetch (no Firestore). Fetches each distinct manifest once, the info.json of the
 * canvases of interest, and the first bytes of their served image to learn the size Studio will
 * store as canvases.width/height. Everything is cached on disk (outside git), so a second run only
 * fetches what is missing: interrupt it at any time and run it again.
 *
 * Cache layout under <cacheDir>:
 *   manifests/<sha256(url)>.json   {url, status, json | error}
 *   info/<sha256(url)>.json        {url, status, json | error}
 *   probe/<sha256(url)>.json       {url, width, height} | {url, error}
 *   facts/<sha256(manifestUrl)>.json   ManifestFacts (what the transform reads)
 *
 * Probe: the served image is streamed and the request aborted as soon as the JPEG SOF / PNG IHDR is
 * seen (at most 256 KB). Some servers ignore Range (clioimg does), so Range is not relied on.
 * Canvases that are not probed inherit the server's size cap inferred from a probed canvas of the
 * same manifest (long side ≤ L), else the info.json size with its declared limits.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { imageSizeFromBytes, infoSizes, infoUrlOf, manifestFacts, type CanvasFacts, type ManifestFacts } from './manifest';

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export interface PrefetchOptions {
  cacheDir: string;
  fetch?: FetchLike;
  /** Canvases to size per manifest (from the dump). Absent → only the first canvas is probed. */
  canvasesOfInterest?: Map<string, Set<string>>;
  /** 'interest' (default): canvases of interest; 'first': one per manifest; 'none': info.json only. */
  probe?: 'interest' | 'first' | 'none';
  concurrency?: number;
  pauseMs?: number;
  refresh?: boolean;
  log?: (s: string) => void;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const PROBE_MAX = 256 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readCache<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
function writeCache(file: string, v: unknown) {
  writeFileSync(file, JSON.stringify(v) + '\n', { mode: 0o600 });
}

export function readFactsCache(cacheDir: string): Map<string, ManifestFacts> {
  const dir = join(cacheDir, 'facts');
  const out = new Map<string, ManifestFacts>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const v = readCache<ManifestFacts>(join(dir, f));
    if (v?.url) out.set(v.url, v);
  }
  return out;
}

export async function prefetch(urls: string[], opts: PrefetchOptions): Promise<Map<string, ManifestFacts>> {
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const log = opts.log ?? (() => {});
  const pause = opts.pauseMs ?? 200;
  const probeMode = opts.probe ?? (opts.canvasesOfInterest ? 'interest' : 'first');
  for (const d of ['manifests', 'info', 'probe', 'facts']) mkdirSync(join(opts.cacheDir, d), { recursive: true, mode: 0o700 });
  let requests = 0;

  async function getJson(kind: 'manifests' | 'info', url: string): Promise<{ status: number; json?: unknown; error?: string }> {
    const file = join(opts.cacheDir, kind, `${sha(url)}.json`);
    const cached = !opts.refresh && readCache<{ status: number; json?: unknown; error?: string }>(file);
    if (cached) return cached;
    let r: { status: number; json?: unknown; error?: string };
    try {
      requests++;
      const res = await doFetch(url, { headers: { Accept: 'application/json, application/ld+json' } });
      r = res.ok ? { status: res.status, json: await res.json() } : { status: res.status, error: `HTTP ${res.status}` };
    } catch (e) {
      r = { status: 0, error: e instanceof Error ? e.message : String(e) };
    }
    // Network errors are not cached as final, so a re-run retries them.
    if (r.status !== 0) writeCache(file, { url, ...r });
    await sleep(pause);
    return r;
  }

  async function probe(url: string): Promise<{ width: number; height: number } | null> {
    const file = join(opts.cacheDir, 'probe', `${sha(url)}.json`);
    const cached = !opts.refresh && readCache<{ width?: number; height?: number; error?: string }>(file);
    if (cached) return cached.width && cached.height ? { width: cached.width, height: cached.height } : null;
    const ac = new AbortController();
    let size: { width: number; height: number } | null = null;
    let error = '';
    try {
      requests++;
      const res = await doFetch(url, { signal: ac.signal });
      if (!res.ok || !res.body) error = `HTTP ${res.status}`;
      else {
        const reader = res.body.getReader();
        const buf = new Uint8Array(PROBE_MAX);
        let n = 0;
        while (n < PROBE_MAX) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const take = Math.min(value.length, PROBE_MAX - n);
          buf.set(value.subarray(0, take), n);
          n += take;
          size = imageSizeFromBytes(buf.subarray(0, n));
          if (size) break;
        }
        ac.abort();
        if (!size) error = 'no size in header';
      }
    } catch (e) {
      if (!size) error = e instanceof Error ? e.message : String(e);
    }
    writeCache(file, size ? { url, ...size } : { url, error });
    await sleep(pause);
    return size;
  }

  async function one(url: string): Promise<ManifestFacts> {
    const factsFile = join(opts.cacheDir, 'facts', `${sha(url)}.json`);
    const cached = !opts.refresh && readCache<ManifestFacts>(factsFile);
    if (cached) return cached;
    const m = await getJson('manifests', url);
    if (!m.json) {
      const f: ManifestFacts = { url, ok: false, error: m.error ?? 'no body', label: '', canvases: [] };
      if (m.status !== 0) writeCache(factsFile, f);
      return f;
    }
    const facts = manifestFacts(url, m.json);
    if (!facts.ok) { writeCache(factsFile, facts); return facts; }
    const interest = opts.canvasesOfInterest?.get(url);
    const targets = interest ? facts.canvases.filter((c) => interest.has(c.id)) : facts.canvases.slice(0, 1);
    let cap: number | null = null;
    for (const c of targets) {
      const iu = infoUrlOf(c.imageUrl);
      const info = iu ? await getJson('info', iu) : null;
      const sizes = info?.json ? infoSizes(info.json) : null;
      if (sizes) { c.infoWidth = sizes.width; c.infoHeight = sizes.height; }
      const doProbe = probeMode === 'interest' || (probeMode === 'first' && c === targets[0]);
      const p = doProbe ? await probe(c.imageUrl) : null;
      if (p) {
        c.servedWidth = p.width;
        c.servedHeight = p.height;
        c.sizeFrom = 'probe';
        if (sizes && Math.max(p.width, p.height) < Math.max(sizes.limitedWidth, sizes.limitedHeight)) cap = Math.max(p.width, p.height);
      } else if (sizes) {
        setFromInfo(c, sizes, cap);
      }
    }
    // Canvases that were not probed: apply the cap inferred from a probed one.
    if (cap) for (const c of targets) if (c.sizeFrom !== 'probe' && c.infoWidth && c.infoHeight) setFromInfo(c, infoSizes({ width: c.infoWidth, height: c.infoHeight })!, cap);
    writeCache(factsFile, facts);
    return facts;
  }

  const out = new Map<string, ManifestFacts>();
  const queue = [...new Set(urls)];
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, opts.concurrency ?? 2) }, async () => {
      while (next < queue.length) {
        const u = queue[next++];
        out.set(u, await one(u));
        if (++done % 20 === 0 || done === queue.length) log(`manifests ${done}/${queue.length} (requests this run: ${requests})`);
      }
    }),
  );
  return out;
}

function setFromInfo(c: CanvasFacts, s: NonNullable<ReturnType<typeof infoSizes>>, cap: number | null) {
  let w = s.limitedWidth;
  let h = s.limitedHeight;
  if (cap && Math.max(w, h) > cap) {
    const k = cap / Math.max(w, h);
    w = Math.round(w * k);
    h = Math.round(h * k);
  }
  c.servedWidth = w;
  c.servedHeight = h;
  c.sizeFrom = 'info';
}

/** Manifest URLs (and canvases with annotations) from a dump. */
export function interestFromDump(pages: { data: { manifestId: string; canvasId: string } }[], old: { data: { manifestId?: string; canvasId?: string } }[] = []): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const { data } of [...pages, ...old]) {
    if (!data.manifestId || !data.canvasId) continue;
    (m.get(data.manifestId) ?? m.set(data.manifestId, new Set()).get(data.manifestId)!).add(data.canvasId);
  }
  return m;
}

/** A list file: one URL per line; blank lines and # comments ignored; TSV → first column that is a URL. */
export function urlsFromList(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const cell = s.split('\t').find((x) => /^https?:\/\//.test(x.trim()));
    if (cell) out.push(cell.trim());
  }
  return [...new Set(out)];
}

/** A fetch over the fixture site, for tests and the rehearsal. */
export function fixtureFetch(site: Map<string, { type: string; body: Uint8Array | string }>, base: string): FetchLike {
  return async (url) => {
    const r = url.startsWith(base) ? site.get(url.slice(base.length)) : undefined;
    if (!r) return new Response('not found', { status: 404 });
    const body = typeof r.body === 'string' ? r.body : new Uint8Array(r.body);
    return new Response(body, { status: 200, headers: { 'content-type': r.type } });
  };
}
