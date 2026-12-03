/**
 * M2 transform: anno dump + Studio's current state + prefetched manifest facts → a plan of rows.
 * Pure (no I/O). The plan is applied by `apply.ts`; the plan file is kept with the backups.
 *
 * Rules (docs/design/anno-merge.md §3, §6, §7):
 * - Users: reuse a Studio user with google_sub `firebase:<uid>`, else the earliest user with the same
 *   lower-cased email (as upsertEmailUser does), else create one with google_sub `firebase:<uid>`.
 * - One PRIVATE personal project per user (`personal_of` = user id; reused if it already exists),
 *   one source per manifest (`source_url` = anno's manifestId verbatim), canvases only for the
 *   canvases that carry annotations (§7 A: the rest are written on first open).
 * - Canvases are found by (source, iiif_canvas_id) like Studio (`iiif_canvas_id` = anno's canvasId
 *   verbatim). An existing canvas of that source is reused with its id and stored size; otherwise the
 *   id is derived from (source id, canvas id), so each source has its own canvases and two users on
 *   one manifest never collide.
 * - Geometry: canvas coordinates × (served image size / canvas size).
 * - Old `annotations` items are duplicates of annotationPages items under other ids. An old item is
 *   dropped when an annotationPages item has the same id, the same content, or the same box
 *   (= edited later in annotationPages). The rest ("old-only") are included or skipped by option.
 * - Every note row carries `import_batch`; ids are derived deterministically so re-runs are no-ops.
 */

import { createHash } from 'node:crypto';

import { normalizeNoteGeometry, serializeNoteMetadata, serializeNoteTags, type NoteMetadataItem } from '@/domain/notes';

import { toIso, type AnnoItem, type AuthUser, type Dump } from './dump';
import { geometryExtent, geometryFromTarget, scaleGeometry, type CanvasGeometry } from './geometry';
import { infoSizes, type CanvasFacts, type ManifestFacts } from './manifest';

export const IMPORT_PROVENANCE = 'imported';
export const PERSONAL_PROJECT_TITLE = 'anno の注記';
export const PERSONAL_PROJECT_DESCRIPTION = 'Imported from anno (anno.ldas.jp). / anno から移行した注記です。';
export const SOURCE_MARK = 'anno-import:';
export const API_KEY_PREFIX_LABEL = 'anno';
export const EMAIL_LINK_PREFIX = 'firebase:';

export interface StudioUser {
  id: string;
  email: string;
  googleSub: string;
  createdAt: string;
}

export interface TransformOptions {
  /** Delta mode: only annotationPages docs updated after this ISO time are in scope. */
  since?: string | null;
  oldOnly?: 'include' | 'skip';
  /** Import uids that own data but have no Firebase Auth record (looked like test data in M0). */
  includeNoAuth?: boolean;
  excludeUids?: string[];
}

export interface TransformInput {
  dump: Dump;
  batch: string;
  now: string;
  studioUsers: StudioUser[];
  /** Prefetched facts by manifest URL. A missing entry is treated like a dead manifest. */
  manifests: Map<string, ManifestFacts>;
  /**
   * Existing canvases by `${sourceId}\n${iiifCanvasId}` (see `readStudioState`). Reused with their id;
   * notes on them are scaled to their stored width/height.
   */
  existingCanvases?: Map<string, { id: string; width: number; height: number }>;
  /** user id → project id of an existing personal project (projects.personal_of). */
  personalProjects?: Map<string, string>;
  /** `${projectId}\n${sourceUrl}` → source id. */
  existingSources?: Map<string, string>;
  /** api key hash → user id already in Studio. */
  existingKeyHashes?: Map<string, string>;
  options?: TransformOptions;
}

export type Row = Record<string, string | number | null>;

export interface LegacyApiKey {
  /** Same arguments as UsersRepo.importLegacyApiKey on branch anno-kojima, plus a derived id. */
  id: string;
  userId: string;
  hash: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Plan {
  batch: string;
  createdAt: string;
  since: string | null;
  users: Row[];
  projects: Row[];
  members: Row[];
  sources: Row[];
  canvases: Row[];
  notes: Row[];
  apiKeys: LegacyApiKey[];
  /** Delta mode: Studio canvas ids whose imported notes are synced (insert/update/delete). */
  scopeCanvasIds: string[];
  /** Every shard base (64 hex) in the dump; imported notes of other bases were deleted in anno. */
  presentBases: string[];
  report: Report;
}

export interface Report {
  users: { uid: string; email: string | null; userId: string; action: 'create' | 'reuse-firebase' | 'reuse-email'; notes: number; manifests: number; flags: string[] }[];
  skippedUsers: { uid: string; reason: string; items: number }[];
  deadManifests: { url: string; error: string; canvases: number; notes: number }[];
  canvasesNotInManifest: { manifest: string; canvasId: string }[];
  sizeFrom: Record<string, number>;
  geometry: { rect: number; polygon: number; curve: number; multiPath: number; svgFallback: number; noGeometry: number; invalid: number };
  bodyFormat: { html: number; plain: number; multiBody: number };
  old: { total: number; sameId: number; sameContent: number; editedLater: number; oldOnly: number; included: number };
  oldOnly: { id: string; uid: string; manifest: string; canvasId: string }[];
  apiKeys: { planned: number; expired: number; conflicts: number; skippedNoUser: number };
  vocab: { users: number; fields: number; notAppliedReusedProject: number };
  flagged: { noteId: string; sourceRef: string; flags: string[] }[];
}

/** Hex SHA-256 of the parts joined by \n. */
const h = (...parts: string[]) => createHash('sha256').update(parts.join('\n')).digest('hex');
/** Deterministic UUID-shaped id (Studio's ids are UUIDs) so re-running a plan is idempotent. */
export function derivedId(kind: string, ...parts: string[]): string {
  const x = h('anno-import', kind, ...parts);
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-5${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
/** Id of a canvas the import creates: one per (source, IIIF canvas), stable across re-runs. */
export const importCanvasId = (sourceId: string, iiifCanvasId: string): string => derivedId('canvas', sourceId, iiifCanvasId);

interface Entry {
  uid: string;
  manifest: string;
  canvas: string;
  item: AnnoItem;
  sourceRef: string;
  createdFallback: string | null;
  modifiedFallback: string | null;
  base: string | null;
}

const isHtml = (s: string) => /<\/?[a-z][^>]*>/i.test(s);
const fragOf = (it: AnnoItem): string => {
  const sel = (it.target as { selector?: unknown } | undefined)?.selector;
  const list = Array.isArray(sel) ? sel : sel ? [sel] : [];
  const f = list.find((s: { type?: string }) => s?.type === 'FragmentSelector') as { value?: string } | undefined;
  return f?.value ?? '';
};
function bodyOf(it: AnnoItem): { text: string; count: number } {
  const bodies = (Array.isArray(it.body) ? it.body : it.body ? [it.body] : []) as { value?: unknown }[];
  const texts = bodies.map((b) => (typeof b?.value === 'string' ? b.value : '')).filter((s) => s !== '');
  return { text: texts.join('\n'), count: bodies.length };
}
function tagsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean))];
}
function metadataOf(v: unknown): NoteMetadataItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((m) => m && typeof m.label === 'string' && typeof m.value === 'string' && m.label.trim() && m.value.trim())
    .map((m) => ({ label: m.label.trim(), value: m.value.trim() }));
}

/** Old `annotations` doc → its item id (the doc's `id` field, else the doc id). */
const oldIdOf = (docId: string, it: AnnoItem) => (typeof it.id === 'string' && it.id ? it.id : docId);

function collectEntries(input: TransformInput, report: Report): { entries: Entry[]; bases: string[]; scopeKeys: Set<string> | null } {
  const { dump } = input;
  const opts = input.options ?? {};
  const since = opts.since ? Date.parse(opts.since) : null;
  const entries: Entry[] = [];
  const bases = new Set<string>();
  const scopeKeys = since === null ? null : new Set<string>();
  const ids = new Set<string>();
  const contentKeys = new Set<string>();
  const boxKeys = new Set<string>();

  for (const d of dump.annotationPages) {
    const p = d.data;
    const base = p.base ?? (d.id.includes('_') ? d.id.slice(0, d.id.lastIndexOf('_')) : d.id);
    bases.add(base);
    const key = `${p.userId}\n${p.manifestId}\n${p.canvasId}`;
    const inScope = since === null || Date.parse(d.updateTime ?? '') > since || Date.parse(toIso(p.modified) ?? '') > since;
    if (scopeKeys && inScope) scopeKeys.add(key);
    for (const it of p.items ?? []) {
      if (typeof it.id === 'string') ids.add(it.id);
      contentKeys.add(`${p.userId}\n${p.canvasId}\n${fragOf(it)}\n${bodyOf(it).text}`);
      boxKeys.add(`${p.userId}\n${p.canvasId}\n${fragOf(it)}`);
    }
  }
  // Second pass so that a canvas split over shards is complete in delta mode too.
  for (const d of dump.annotationPages) {
    const p = d.data;
    const key = `${p.userId}\n${p.manifestId}\n${p.canvasId}`;
    if (scopeKeys && !scopeKeys.has(key)) continue;
    const base = p.base ?? d.id.slice(0, Math.max(0, d.id.lastIndexOf('_')));
    (p.items ?? []).forEach((it, k) => {
      entries.push({
        uid: p.userId,
        manifest: p.manifestId,
        canvas: p.canvasId,
        item: it,
        sourceRef: typeof it.id === 'string' && it.id ? it.id : `${d.id}#${k}`,
        createdFallback: toIso(p.created) ?? d.createTime,
        modifiedFallback: toIso(p.modified) ?? d.updateTime,
        base,
      });
    });
  }

  const old = report.old;
  for (const d of dump.annotations) {
    const it = d.data;
    old.total++;
    const uid = it.userId ?? '';
    const id = oldIdOf(d.id, it);
    if (ids.has(id)) { old.sameId++; continue; }
    if (contentKeys.has(`${uid}\n${it.canvasId}\n${fragOf(it)}\n${bodyOf(it).text}`)) { old.sameContent++; continue; }
    if (boxKeys.has(`${uid}\n${it.canvasId}\n${fragOf(it)}`)) { old.editedLater++; continue; }
    old.oldOnly++;
    report.oldOnly.push({ id, uid, manifest: it.manifestId ?? '', canvasId: it.canvasId ?? '' });
    if ((opts.oldOnly ?? 'include') !== 'include' || !uid || !it.manifestId || !it.canvasId) continue;
    // The old collection is frozen (last write 2026-07-01), so it is never in a delta's scope.
    if (scopeKeys) continue;
    old.included++;
    entries.push({
      uid,
      manifest: it.manifestId,
      canvas: it.canvasId,
      item: it,
      sourceRef: id,
      createdFallback: d.createTime,
      modifiedFallback: d.updateTime,
      base: null,
    });
  }
  return { entries, bases: [...bases].sort(), scopeKeys };
}

function emptyReport(): Report {
  return {
    users: [],
    skippedUsers: [],
    deadManifests: [],
    canvasesNotInManifest: [],
    sizeFrom: {},
    geometry: { rect: 0, polygon: 0, curve: 0, multiPath: 0, svgFallback: 0, noGeometry: 0, invalid: 0 },
    bodyFormat: { html: 0, plain: 0, multiBody: 0 },
    old: { total: 0, sameId: 0, sameContent: 0, editedLater: 0, oldOnly: 0, included: 0 },
    oldOnly: [],
    apiKeys: { planned: 0, expired: 0, conflicts: 0, skippedNoUser: 0 },
    vocab: { users: 0, fields: 0, notAppliedReusedProject: 0 },
    flagged: [],
  };
}

/** Manifest URLs in the dump, so the caller can look up the sources (and canvases) already in Studio. */
export function candidateManifests(dump: Dump): string[] {
  const s = new Set<string>();
  for (const d of dump.annotationPages) s.add(d.data.manifestId);
  for (const d of dump.annotations) if (d.data.manifestId) s.add(d.data.manifestId);
  return [...s];
}

function vocabLabels(doc: { vocabularies?: { properties?: unknown }[]; fields?: unknown }): string[] {
  const raw: unknown[] = [];
  for (const v of doc.vocabularies ?? []) if (Array.isArray(v?.properties)) raw.push(...v.properties);
  if (Array.isArray(doc.fields)) raw.push(...doc.fields);
  return [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
}

/** projects.fields JSON (domain/fields.ts shape) with the `note` level (added on another branch). */
export function noteFieldsJson(labels: string[]): string | null {
  if (!labels.length) return null;
  const note = labels.slice(0, 50).map((label) => ({ label: label.slice(0, 200), name: null, type: 'text', options: [], default: null, required: false, hint: null }));
  return JSON.stringify({ source: [], canvas: [], char: [], region: [], note });
}

interface CanvasPlan {
  id: string;
  sx: number;
  sy: number;
  row: Row;
}

export function buildPlan(input: TransformInput): Plan {
  const opts = input.options ?? {};
  const report = emptyReport();
  const { entries, bases, scopeKeys } = collectEntries(input, report);
  const auth = new Map<string, AuthUser>(input.dump.authUsers.map((a) => [a.uid, a]));
  const exclude = new Set(opts.excludeUids ?? []);

  // --- users -------------------------------------------------------------------------------
  const itemsByUid = new Map<string, number>();
  for (const e of entries) itemsByUid.set(e.uid, (itemsByUid.get(e.uid) ?? 0) + 1);
  const uidsWithData = new Set<string>([...itemsByUid.keys()]);
  if (!scopeKeys) {
    for (const k of input.dump.apiKeys) if (k.data.userId) uidsWithData.add(k.data.userId);
    for (const v of input.dump.vocabularies) uidsWithData.add(v.id);
  }
  // Collision priority: the user with most items keeps the standard canvas id.
  const uids = [...uidsWithData].sort((a, b) => (itemsByUid.get(b) ?? 0) - (itemsByUid.get(a) ?? 0) || (a < b ? -1 : 1));

  const bySub = new Map(input.studioUsers.map((u) => [u.googleSub, u]));
  const byEmail = new Map<string, StudioUser>();
  for (const u of [...input.studioUsers].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
    const e = u.email.toLowerCase();
    if (!byEmail.has(e)) byEmail.set(e, u);
  }

  const users: Row[] = [];
  const userOf = new Map<string, { userId: string; reportIndex: number }>();
  for (const uid of uids) {
    const a = auth.get(uid);
    const n = itemsByUid.get(uid) ?? 0;
    if (exclude.has(uid)) { report.skippedUsers.push({ uid, reason: 'excluded', items: n }); continue; }
    if ((!a || !a.email) && !opts.includeNoAuth) {
      report.skippedUsers.push({ uid, reason: a ? 'no email' : 'no auth record', items: n });
      continue;
    }
    const email = (a?.email ?? `${uid}@anno-import.invalid`).toLowerCase();
    const flags: string[] = [];
    if (!a) flags.push('no-auth');
    if (a?.disabled) flags.push('disabled');
    if (/@example\.(org|com)$/.test(email)) flags.push('example-address');
    const sub = `${EMAIL_LINK_PREFIX}${uid}`;
    let userId: string;
    let action: Report['users'][number]['action'];
    const known = bySub.get(sub) ?? null;
    const sameEmail = known ? null : byEmail.get(email) ?? null;
    if (known) { userId = known.id; action = 'reuse-firebase'; }
    else if (sameEmail) { userId = sameEmail.id; action = 'reuse-email'; }
    else {
      userId = derivedId('user', uid);
      action = 'create';
      const created = toIso(a?.created) ?? input.now;
      users.push({
        id: userId,
        google_sub: sub,
        email,
        name: email.slice(0, email.indexOf('@')),
        picture: null,
        created_at: created,
        last_seen_at: toIso(a?.lastSignIn) ?? created,
      });
    }
    userOf.set(uid, { userId, reportIndex: report.users.length });
    report.users.push({ uid, email: a?.email ?? null, userId, action, notes: 0, manifests: 0, flags });
  }

  // --- personal projects -------------------------------------------------------------------
  const vocabByUid = new Map(input.dump.vocabularies.map((v) => [v.id, vocabLabels(v.data)]));
  const projects: Row[] = [];
  const members: Row[] = [];
  const projectOf = new Map<string, string>();
  for (const [uid, { userId }] of userOf) {
    const existing = input.personalProjects?.get(userId);
    const labels = vocabByUid.get(uid) ?? [];
    if (labels.length) { report.vocab.users++; report.vocab.fields += Math.min(labels.length, 50); }
    if (existing) {
      projectOf.set(uid, existing);
      if (labels.length) report.vocab.notAppliedReusedProject++;
      continue;
    }
    const id = derivedId('project', uid);
    projectOf.set(uid, id);
    projects.push({
      id,
      title: PERSONAL_PROJECT_TITLE,
      description: PERSONAL_PROJECT_DESCRIPTION,
      owner_id: userId,
      visibility: 'private',
      attribution: '',
      license: 'CC-BY-4.0',
      revision: 0,
      created_at: input.now,
      updated_at: input.now,
      fields: noteFieldsJson(labels),
      personal_of: userId,
    });
    members.push({ project_id: id, user_id: userId, role: 'owner', added_at: input.now });
  }

  // --- sources, canvases, notes ------------------------------------------------------------
  const sources: Row[] = [];
  const canvases: Row[] = [];
  const notes: Row[] = [];
  const sourceOf = new Map<string, string>();
  const sortInProject = new Map<string, number>();
  const canvasPlans = new Map<string, CanvasPlan>();
  const dead = new Map<string, Report['deadManifests'][number]>();
  const manifestsOfUid = new Map<string, Set<string>>();
  const scopeCanvasIds = new Set<string>();

  // Deterministic order: users by priority, then manifest, canvas, then the item order in anno.
  const rank = new Map(uids.map((u, i) => [u, i]));
  const ordered = entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (rank.get(a.e.uid)! - rank.get(b.e.uid)!) || (a.e.manifest < b.e.manifest ? -1 : a.e.manifest > b.e.manifest ? 1 : 0) || (a.e.canvas < b.e.canvas ? -1 : a.e.canvas > b.e.canvas ? 1 : 0) || a.i - b.i)
    .map((x) => x.e);

  // Extent of each canvas's annotations, for canvases without a usable manifest.
  const extent = new Map<string, { maxX: number; maxY: number }>();
  for (const e of ordered) {
    const g = geometryFromTarget(e.item.target);
    if (!g) continue;
    const k = `${e.uid}\n${e.manifest}\n${e.canvas}`;
    const x = geometryExtent(g.geometry);
    const cur = extent.get(k) ?? { maxX: 1, maxY: 1 };
    extent.set(k, { maxX: Math.max(cur.maxX, x.maxX), maxY: Math.max(cur.maxY, x.maxY) });
  }

  function sourceFor(projectId: string, manifest: string): string {
    const k = `${projectId}\n${manifest}`;
    const known = sourceOf.get(k);
    if (known) return known;
    // Plans list every source they need; the importer skips ids that already exist.
    const id = input.existingSources?.get(k) ?? derivedId('source', projectId, manifest);
    sourceOf.set(k, id);
    const m = input.manifests.get(manifest);
    const order = sortInProject.get(projectId) ?? 0;
    sortInProject.set(projectId, order + 1);
    sources.push({
      id,
      project_id: projectId,
      title: (m?.ok && m.label) || manifest,
      source_url: manifest,
      source_type: 'iiif',
      attribution: '',
      imported_from: `${SOURCE_MARK}${input.batch}`,
      sort_order: order,
      created_at: input.now,
      updated_at: input.now,
    });
    return id;
  }

  function canvasFor(e: Entry, projectId: string, sourceId: string, userId: string): CanvasPlan {
    const key = `${e.uid}\n${e.manifest}\n${e.canvas}`;
    const done = canvasPlans.get(key);
    if (done) return done;
    const m = input.manifests.get(e.manifest);
    const facts: CanvasFacts | undefined = m?.ok ? m.canvases.find((c) => c.id === e.canvas) : undefined;
    if (!m || !m.ok) {
      const d = dead.get(e.manifest) ?? { url: e.manifest, error: m?.error ?? 'not prefetched', canvases: 0, notes: 0 };
      d.canvases++;
      dead.set(e.manifest, d);
    } else if (!facts) {
      report.canvasesNotInManifest.push({ manifest: e.manifest, canvasId: e.canvas });
    }

    let width: number;
    let height: number;
    let sx = 1;
    let sy = 1;
    let from: string;
    const info = facts ? infoSizes({ width: facts.infoWidth, height: facts.infoHeight }) : null;
    if (facts && facts.servedWidth && facts.servedHeight) {
      width = facts.servedWidth;
      height = facts.servedHeight;
      from = facts.sizeFrom ?? 'probe';
    } else if (facts && info) {
      width = info.limitedWidth;
      height = info.limitedHeight;
      from = 'info';
    } else if (facts && facts.canvasWidth && facts.canvasHeight) {
      width = facts.canvasWidth;
      height = facts.canvasHeight;
      from = 'canvas';
    } else {
      const x = extent.get(key) ?? { maxX: 1, maxY: 1 };
      width = Math.max(1, Math.ceil(x.maxX));
      height = Math.max(1, Math.ceil(x.maxY));
      from = 'annotations';
    }
    if (facts?.canvasWidth && facts.canvasHeight) {
      sx = width / facts.canvasWidth;
      sy = height / facts.canvasHeight;
    } else if (facts) {
      from += '+no-canvas-size';
    }
    report.sizeFrom[from] = (report.sizeFrom[from] ?? 0) + 1;

    const existing = input.existingCanvases?.get(`${sourceId}\n${e.canvas}`);
    const id = existing?.id ?? importCanvasId(sourceId, e.canvas);
    if (existing && facts?.canvasWidth && facts.canvasHeight) {
      // Already in this source (e.g. opened in Studio before the import): use its stored size.
      width = existing.width;
      height = existing.height;
      sx = width / facts.canvasWidth;
      sy = height / facts.canvasHeight;
    }
    // Plans list every canvas they need; the importer skips ids that already exist.
    const row: Row = {
      id,
      project_id: projectId,
      source_id: sourceId,
      label: facts?.label ?? (e.canvas.split('/').pop() || e.canvas),
      sort_order: facts ? facts.index : 100000 + canvases.length,
      image_url: facts?.imageUrl ?? '',
      thumb_url: facts?.thumbUrl ?? null,
      iiif_canvas_id: e.canvas,
      width: Math.round(width),
      height: Math.round(height),
      iiif_width: facts?.infoWidth ?? null,
      iiif_height: facts?.infoHeight ?? null,
      status: 'untouched',
      revision: 0,
      created_at: input.now,
      updated_at: input.now,
      updated_by: userId,
    };
    canvases.push(row);
    const plan = { id, sx, sy, row };
    canvasPlans.set(key, plan);
    scopeCanvasIds.add(id);
    return plan;
  }

  const seenNote = new Set<string>();
  for (const e of ordered) {
    const u = userOf.get(e.uid);
    if (!u) continue;
    const projectId = projectOf.get(e.uid)!;
    const sourceId = sourceFor(projectId, e.manifest);
    const c = canvasFor(e, projectId, sourceId, u.userId);
    (manifestsOfUid.get(e.uid) ?? manifestsOfUid.set(e.uid, new Set()).get(e.uid)!).add(e.manifest);
    const parsed = geometryFromTarget(e.item.target);
    if (!parsed) { report.geometry.noGeometry++; continue; }
    const g: CanvasGeometry = scaleGeometry(parsed.geometry, c.sx, c.sy);
    let norm;
    try {
      norm = normalizeNoteGeometry(g.shape === 'rect' ? { shape: 'rect', b: g.b } : { shape: 'polygon', points: g.points });
    } catch {
      report.geometry.invalid++;
      continue;
    }
    const id = derivedId('note', e.sourceRef);
    if (seenNote.has(id)) continue;
    seenNote.add(id);
    report.geometry[norm.shape]++;
    const flags: string[] = [];
    if (parsed.flags.curve) { report.geometry.curve++; flags.push('curve'); }
    if (parsed.flags.multiPath) { report.geometry.multiPath++; flags.push(`paths=${parsed.flags.multiPath}`); }
    if (parsed.flags.svgFallback) { report.geometry.svgFallback++; flags.push('svg-fallback'); }
    if (!e.base) flags.push('old-only');
    if (flags.length) report.flagged.push({ noteId: id, sourceRef: e.sourceRef, flags });
    const body = bodyOf(e.item);
    if (body.count > 1) report.bodyFormat.multiBody++;
    const fmt = isHtml(body.text) ? 'html' : 'plain';
    report.bodyFormat[fmt]++;
    const created = toIso(e.item.created) ?? e.createdFallback ?? input.now;
    const d = dead.get(e.manifest);
    if (d) d.notes++;
    notes.push({
      id,
      canvas_id: c.id,
      project_id: projectId,
      shape: norm.shape,
      points: norm.points ? JSON.stringify(norm.points) : null,
      x1: norm.x1,
      y1: norm.y1,
      x2: norm.x2,
      y2: norm.y2,
      body: body.text,
      body_format: fmt,
      metadata: serializeNoteMetadata(metadataOf(e.item.metadata)),
      tags: serializeNoteTags(tagsOf(e.item.tags)),
      provenance: IMPORT_PROVENANCE,
      source_ref: e.sourceRef,
      import_batch: input.batch,
      created_by: u.userId,
      created_at: created,
      updated_by: u.userId,
      updated_at: toIso(e.item.modified) ?? e.modifiedFallback ?? created,
    });
    report.users[u.reportIndex].notes++;
  }
  for (const [uid, s] of manifestsOfUid) {
    const u = userOf.get(uid);
    if (u) report.users[u.reportIndex].manifests = s.size;
  }
  report.deadManifests = [...dead.values()];

  // --- api keys ----------------------------------------------------------------------------
  const apiKeys: LegacyApiKey[] = [];
  const nowMs = Date.parse(input.now);
  for (const k of scopeKeys ? [] : input.dump.apiKeys) {
    const u = userOf.get(k.data.userId);
    if (!u) { report.apiKeys.skippedNoUser++; continue; }
    const exp = toIso(k.data.expiresAt);
    if (exp && Date.parse(exp) < nowMs) { report.apiKeys.expired++; continue; }
    const owner = input.existingKeyHashes?.get(k.data.keyHash);
    if (owner && owner !== u.userId) { report.apiKeys.conflicts++; continue; }
    report.apiKeys.planned++;
    apiKeys.push({
      id: derivedId('apikey', k.id),
      userId: u.userId,
      hash: k.data.keyHash,
      label: k.data.name ? `${k.data.name} (anno)` : 'anno',
      createdAt: toIso(k.data.createdAt) ?? k.createTime ?? input.now,
      lastUsedAt: toIso(k.data.lastUsed),
    });
  }

  return {
    batch: input.batch,
    createdAt: input.now,
    since: opts.since ?? null,
    users,
    projects,
    members,
    sources,
    canvases,
    notes,
    apiKeys,
    scopeCanvasIds: scopeKeys ? [...scopeCanvasIds] : [],
    presentBases: bases,
    report,
  };
}
