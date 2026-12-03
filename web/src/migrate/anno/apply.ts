/**
 * M3/M5 importer: applies a plan (transform.ts) to a database through the D1 interface, so the same
 * code writes local D1 (wrangler getPlatformProxy), Turso (storage/turso/d1-compat) and the test fake.
 *
 * - Idempotent: rows whose key already exists are skipped (looked up first, then INSERT OR IGNORE).
 *   A failed run is resumed by running it again.
 * - Batched: rows go through json_each() (D1's 100-bound-variable limit), ≤ 200 rows / 200 KB per
 *   statement, ≤ 10 statements per db.batch (one transaction).
 * - Delta mode (plan.since set): for the canvases in scope, imported notes are synced: new → insert,
 *   changed in anno → update, gone in anno → delete. A note whose updated_at is after `since` was
 *   edited in Studio and is left alone (reported as a conflict).
 * - Every committed change goes to the ledger (with before-images for updates/deletes), so `rollback`
 *   can undo exactly this batch. Without a ledger, rollback falls back to the DB markers
 *   (notes.import_batch, sources.imported_from).
 * - Rows written are estimated as 1 + number of indexes per inserted/deleted row (D1 and Turso count
 *   index entries), and measured from meta.rows_written where the driver reports it (D1).
 */

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import { geometryFromTarget } from './geometry';
import type { Dump } from './dump';
import type { ManifestFacts } from './manifest';
import { SOURCE_MARK, derivedId, type LegacyApiKey, type Plan, type Row, type StudioUser } from './transform';

export type Table = 'users' | 'projects' | 'project_members' | 'sources' | 'canvases' | 'notes' | 'api_keys';

export interface LedgerEntry {
  batch: string;
  op: 'insert' | 'update' | 'delete';
  table: Table;
  /** Primary key value (project_members: "project_id\nuser_id"). */
  key: string;
  /** Row before the change (update / delete). */
  before?: Row;
}

export interface ApplyOptions {
  dryRun?: boolean;
  onLedger?: (entries: LedgerEntry[]) => void;
  log?: (s: string) => void;
}

export interface TableResult {
  planned: number;
  existing: number;
  insert: number;
  update: number;
  delete: number;
  conflicts: number;
}

export interface ApplyResult {
  tables: Record<Table, TableResult>;
  indexes: Record<string, number>;
  estimatedRowsWritten: number;
  measuredRowsWritten: number | null;
  warnings: string[];
}

const ORDER: Table[] = ['users', 'projects', 'project_members', 'sources', 'canvases', 'notes', 'api_keys'];
const ROWS_PER_STMT = 200;
const BYTES_PER_STMT = 200_000;
const STMTS_PER_BATCH = 10;

const keyOf = (table: Table, r: Row): string =>
  table === 'project_members' ? `${r.project_id}\n${r.user_id}` : String(r.id);

function chunkRows(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  let cur: Row[] = [];
  let bytes = 0;
  for (const r of rows) {
    const b = JSON.stringify(r).length;
    if (cur.length && (cur.length >= ROWS_PER_STMT || bytes + b > BYTES_PER_STMT)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(r);
    bytes += b;
  }
  if (cur.length) out.push(cur);
  return out;
}

const chunk = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function columnsOf(db: D1Database, table: string): Promise<Set<string>> {
  const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}

export async function indexCounts(db: D1Database): Promise<Record<string, number>> {
  const { results } = await db
    .prepare("SELECT tbl_name AS t, COUNT(*) AS n FROM sqlite_master WHERE type = 'index' GROUP BY tbl_name")
    .all<{ t: string; n: number }>();
  return Object.fromEntries(results.map((r) => [r.t, Number(r.n)]));
}

async function existingKeys(db: D1Database, table: Table, keys: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunk(keys, 500)) {
    const sql =
      table === 'project_members'
        ? `SELECT project_id || char(10) || user_id AS k FROM project_members
             WHERE project_id || char(10) || user_id IN (SELECT value FROM json_each(?))`
        : `SELECT id AS k FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`;
    const { results } = await db.prepare(sql).bind(JSON.stringify(part)).all<{ k: string }>();
    for (const r of results) found.add(r.k);
  }
  return found;
}

function insertStmt(db: D1Database, table: Table, cols: string[], rows: Row[]): D1PreparedStatement {
  const sel = cols.map((c) => `json_extract(value, '$.${c}')`).join(', ');
  return db
    .prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) SELECT ${sel} FROM json_each(?)`)
    .bind(JSON.stringify(rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])))));
}

const apiKeyRow = (k: LegacyApiKey): Row => ({
  id: k.id,
  user_id: k.userId,
  name: k.label,
  prefix: 'anno',
  key_hash: k.hash,
  created_at: k.createdAt,
  last_used_at: k.lastUsedAt,
});

const NOTE_SYNC_COLS = ['shape', 'points', 'x1', 'y1', 'x2', 'y2', 'body', 'body_format', 'metadata', 'tags', 'updated_by', 'updated_at'];
const ANNO_REF = /^([0-9a-f]{64})_\d+:/;

export async function applyPlan(db: D1Database, plan: Plan, opts: ApplyOptions = {}): Promise<ApplyResult> {
  const log = opts.log ?? (() => {});
  const warnings: string[] = [];
  const all = await indexCounts(db);
  const indexes = Object.fromEntries(ORDER.map((t) => [t, all[t] ?? 0]));
  const projectCols = await columnsOf(db, 'projects');
  const tables = Object.fromEntries(ORDER.map((t) => [t, { planned: 0, existing: 0, insert: 0, update: 0, delete: 0, conflicts: 0 }])) as Record<Table, TableResult>;

  const rowsByTable: Record<Table, Row[]> = {
    users: plan.users,
    projects: plan.projects.map((p) => {
      if (projectCols.has('personal_of')) return p;
      const { personal_of: _drop, ...rest } = p;
      void _drop;
      return rest;
    }),
    project_members: plan.members,
    sources: plan.sources,
    canvases: plan.canvases,
    notes: plan.notes,
    api_keys: plan.apiKeys.map(apiKeyRow),
  };
  if (!projectCols.has('personal_of') && plan.projects.length) {
    warnings.push('projects.personal_of is missing on the target (migration 0033 not applied): personal projects are written without it, so /open would create a second one. Apply 0033 first on staging/production.');
  }

  // --- what to insert ----------------------------------------------------------------------
  const toInsert: Record<Table, Row[]> = { users: [], projects: [], project_members: [], sources: [], canvases: [], notes: [], api_keys: [] };
  for (const t of ORDER) {
    const rows = rowsByTable[t];
    tables[t].planned = rows.length;
    const have = await existingKeys(db, t, rows.map((r) => keyOf(t, r)));
    tables[t].existing = have.size;
    toInsert[t] = rows.filter((r) => !have.has(keyOf(t, r)));
  }
  // API keys: idempotent by hash; refuse a hash that belongs to another user (UsersRepo.importLegacyApiKey rule).
  if (toInsert.api_keys.length) {
    const { results } = await db
      .prepare('SELECT key_hash, user_id FROM api_keys WHERE key_hash IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(toInsert.api_keys.map((r) => r.key_hash)))
      .all<{ key_hash: string; user_id: string }>();
    const owner = new Map(results.map((r) => [r.key_hash, r.user_id]));
    toInsert.api_keys = toInsert.api_keys.filter((r) => {
      const o = owner.get(String(r.key_hash));
      if (!o) return true;
      if (o !== r.user_id) { tables.api_keys.conflicts++; warnings.push(`api key ${String(r.key_hash).slice(0, 8)}… belongs to another Studio user; skipped`); }
      else tables.api_keys.existing++;
      return false;
    });
  }
  // Canvases: a canvas id owned by another project cannot be written (Studio refuses it too).
  if (toInsert.canvases.length) {
    const { results } = await db
      .prepare('SELECT id, project_id FROM canvases WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(toInsert.canvases.map((r) => r.id)))
      .all<{ id: string; project_id: string }>();
    if (results.length) warnings.push(`${results.length} canvases appeared since planning; re-plan`);
  }
  for (const t of ORDER) tables[t].insert = toInsert[t].length;

  // --- delta sync of notes -----------------------------------------------------------------
  const updates: { row: Row; before: Row }[] = [];
  const deletes: Row[] = [];
  if (plan.since) {
    const since = Date.parse(plan.since);
    const desired = new Map(plan.notes.map((n) => [String(n.id), n]));
    const present = new Set(plan.presentBases);
    const scope = new Set(plan.scopeCanvasIds);
    const { results: imported } = await db.prepare('SELECT * FROM notes WHERE import_batch IS NOT NULL').all<Row>();
    for (const cur of imported) {
      const ref = String(cur.source_ref ?? '');
      const m = ANNO_REF.exec(ref);
      if (!m) continue; // old-only items are frozen in anno
      const want = desired.get(String(cur.id));
      const inScope = scope.has(String(cur.canvas_id)) || !present.has(m[1]);
      if (!inScope) continue;
      const editedInStudio = Date.parse(String(cur.updated_at)) > since;
      if (!want) {
        if (editedInStudio) { tables.notes.conflicts++; continue; }
        deletes.push(cur);
      } else if (NOTE_SYNC_COLS.some((c) => (want[c] ?? null) !== (cur[c] ?? null))) {
        if (editedInStudio) { tables.notes.conflicts++; continue; }
        updates.push({ row: want, before: cur });
      }
    }
    tables.notes.update = updates.length;
    tables.notes.delete = deletes.length;
  }

  // --- estimate ------------------------------------------------------------------------------
  const idx = (t: string) => indexes[t] ?? 0;
  let estimate = 0;
  for (const t of ORDER) estimate += toInsert[t].length * (1 + idx(t));
  estimate += updates.length; // notes' only secondary index is on canvas_id, which a sync never changes
  estimate += deletes.length * (1 + idx('notes'));

  if (opts.dryRun) return { tables, indexes, estimatedRowsWritten: estimate, measuredRowsWritten: null, warnings };

  // --- write ----------------------------------------------------------------------------------
  let measured = 0;
  let measuredSeen = false;
  const run = async (stmts: D1PreparedStatement[], ledger: LedgerEntry[]) => {
    for (const group of chunk(stmts, STMTS_PER_BATCH)) {
      const res = await db.batch(group);
      for (const r of res) {
        const w = (r as { meta?: { rows_written?: number } }).meta?.rows_written;
        if (typeof w === 'number') { measured += w; if (w > 0) measuredSeen = true; }
      }
    }
    if (ledger.length) opts.onLedger?.(ledger);
  };

  for (const t of ORDER) {
    const rows = toInsert[t];
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]);
    // One db.batch per ≤ 10 statements; the ledger is written after each transaction commits.
    for (const group of chunk(chunkRows(rows), STMTS_PER_BATCH)) {
      await run(group.map((g) => insertStmt(db, t, cols, g)), group.flat().map((r) => ({ batch: plan.batch, op: 'insert' as const, table: t, key: keyOf(t, r) })));
    }
    log(`${t}: inserted ${rows.length}`);
  }
  for (const part of chunk(updates, 100)) {
    const stmts = part.map(({ row }) =>
      db.prepare(`UPDATE notes SET ${NOTE_SYNC_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).bind(...NOTE_SYNC_COLS.map((c) => row[c] ?? null), row.id),
    );
    await run(stmts, part.map(({ row, before }) => ({ batch: plan.batch, op: 'update' as const, table: 'notes' as const, key: String(row.id), before })));
  }
  for (const part of chunk(deletes, 500)) {
    const stmt = db.prepare('DELETE FROM notes WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(part.map((r) => r.id)));
    await run([stmt], part.map((r) => ({ batch: plan.batch, op: 'delete' as const, table: 'notes' as const, key: String(r.id), before: r })));
  }
  if (updates.length || deletes.length) log(`notes: updated ${updates.length}, deleted ${deletes.length}`);

  return { tables, indexes, estimatedRowsWritten: estimate, measuredRowsWritten: measuredSeen ? measured : null, warnings };
}

// --- rollback ------------------------------------------------------------------------------

export interface RollbackResult {
  deleted: Record<string, number>;
  restored: number;
}

/**
 * Undo one batch. With ledger entries: exactly what the batch did, in reverse (inserted rows are
 * deleted, updated/deleted notes are restored). Without: notes by import_batch and sources (with their
 * canvases and notes) by imported_from; projects and users then stay and are listed by the caller.
 */
export async function rollbackBatch(db: D1Database, batch: string, ledger: LedgerEntry[] | null): Promise<RollbackResult> {
  const deleted: Record<string, number> = {};
  let restored = 0;
  const changes = (r: { meta?: { changes?: number } }) => r.meta?.changes ?? 0;
  // Count first: on D1, meta.changes also counts rows written by triggers (canvas tombstones).
  const del = async (table: string, sql: string, keys: string[]) => {
    for (const part of chunk(keys, 500)) {
      const where = sql.slice(sql.indexOf(' WHERE '));
      const c = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}${where}`).bind(JSON.stringify(part)).first<{ n: number }>();
      await db.prepare(sql).bind(JSON.stringify(part)).run();
      deleted[table] = (deleted[table] ?? 0) + Number(c?.n ?? 0);
    }
  };

  if (!ledger) {
    const n = await db.prepare('DELETE FROM notes WHERE import_batch = ?').bind(batch).run();
    deleted.notes = changes(n);
    const src = `${SOURCE_MARK}${batch}`;
    const inSrc = 'FROM canvases WHERE source_id IN (SELECT id FROM sources WHERE imported_from = ?)';
    deleted.canvases = Number((await db.prepare(`SELECT COUNT(*) AS n ${inSrc}`).bind(src).first<{ n: number }>())?.n ?? 0);
    await db.prepare(`DELETE ${inSrc}`).bind(src).run();
    const s = await db.prepare('DELETE FROM sources WHERE imported_from = ?').bind(src).run();
    deleted.sources = changes(s);
    return { deleted, restored };
  }

  const mine = ledger.filter((e) => e.batch === batch);
  const ins = (t: Table) => mine.filter((e) => e.op === 'insert' && e.table === t).map((e) => e.key);

  // Notes changed by a delta: restore before-images first (reverse order).
  for (const e of [...mine].reverse()) {
    if (e.table !== 'notes' || !e.before || e.op === 'insert') continue;
    const cols = Object.keys(e.before);
    await db.prepare(`INSERT OR REPLACE INTO notes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => e.before![c] ?? null)).run();
    restored++;
  }
  await del('notes', 'DELETE FROM notes WHERE id IN (SELECT value FROM json_each(?))', ins('notes'));
  await del('api_keys', 'DELETE FROM api_keys WHERE id IN (SELECT value FROM json_each(?))', ins('api_keys'));
  // Notes written later onto a canvas this batch created would block nothing (no FK enforcement on
  // Turso), so remove them with the canvas, as deleteCanvas does.
  await del('notes', 'DELETE FROM notes WHERE canvas_id IN (SELECT value FROM json_each(?))', ins('canvases'));
  await del('canvases', 'DELETE FROM canvases WHERE id IN (SELECT value FROM json_each(?))', ins('canvases'));
  await del('sources', 'DELETE FROM sources WHERE id IN (SELECT value FROM json_each(?))', ins('sources'));
  await del(
    'project_members',
    "DELETE FROM project_members WHERE project_id || char(10) || user_id IN (SELECT value FROM json_each(?))",
    ins('project_members'),
  );
  await del('projects', 'DELETE FROM projects WHERE id IN (SELECT value FROM json_each(?))', ins('projects'));
  // A user created by the batch is removed only if nothing else refers to them since.
  await del(
    'users',
    `DELETE FROM users WHERE id IN (SELECT value FROM json_each(?))
       AND id NOT IN (SELECT user_id FROM project_members) AND id NOT IN (SELECT owner_id FROM projects)`,
    ins('users'),
  );
  return { deleted, restored };
}

// --- Studio state the transform needs ------------------------------------------------------

export async function readStudioState(db: D1Database, manifestUrls: string[], keyHashes: string[]) {
  const { results: users } = await db.prepare('SELECT id, email, google_sub, created_at FROM users').all<{ id: string; email: string; google_sub: string; created_at: string }>();
  const studioUsers: StudioUser[] = users.map((u) => ({ id: u.id, email: u.email, googleSub: u.google_sub, createdAt: u.created_at }));
  // Canvases are unique per (source, iiif_canvas_id), not by id (migration 0035): look them up that way.
  const existingCanvases = new Map<string, { id: string; width: number; height: number }>();
  for (const part of chunk(manifestUrls, 500)) {
    const { results } = await db
      .prepare(
        "SELECT c.id, c.source_id, c.iiif_canvas_id, c.width, c.height FROM canvases c JOIN sources s ON s.id = c.source_id WHERE s.source_type = 'iiif' AND s.source_url IN (SELECT value FROM json_each(?)) AND c.iiif_canvas_id IS NOT NULL",
      )
      .bind(JSON.stringify(part))
      .all<{ id: string; source_id: string; iiif_canvas_id: string; width: number; height: number }>();
    for (const r of results) {
      existingCanvases.set(`${r.source_id}\n${r.iiif_canvas_id}`, { id: r.id, width: Number(r.width), height: Number(r.height) });
    }
  }
  const personalProjects = new Map<string, string>();
  if ((await columnsOf(db, 'projects')).has('personal_of')) {
    const { results } = await db.prepare('SELECT id, personal_of FROM projects WHERE personal_of IS NOT NULL').all<{ id: string; personal_of: string }>();
    for (const r of results) personalProjects.set(r.personal_of, r.id);
  }
  const existingSources = new Map<string, string>();
  const { results: srcs } = await db.prepare("SELECT id, project_id, source_url FROM sources WHERE source_type = 'iiif' AND source_url IS NOT NULL").all<{ id: string; project_id: string; source_url: string }>();
  for (const s of srcs) existingSources.set(`${s.project_id}\n${s.source_url}`, s.id);
  const existingKeyHashes = new Map<string, string>();
  for (const part of chunk(keyHashes, 500)) {
    const { results } = await db.prepare('SELECT key_hash, user_id FROM api_keys WHERE key_hash IN (SELECT value FROM json_each(?))').bind(JSON.stringify(part)).all<{ key_hash: string; user_id: string }>();
    for (const r of results) existingKeyHashes.set(r.key_hash, r.user_id);
  }
  return { studioUsers, existingCanvases, personalProjects, existingSources, existingKeyHashes };
}

// --- verify --------------------------------------------------------------------------------

export interface VerifyResult {
  perUser: { uid: string; userId: string; expected: number; actual: number }[];
  perManifest: { manifest: string; expected: number; actual: number }[];
  samples: number;
  sampleFailures: { sourceRef: string; reason: string }[];
  maxErrorCanvasPx: number;
  ok: boolean;
}

/**
 * Compares the DB with the plan (counts per user and per manifest) and re-derives a sample of notes
 * from the dump itself: the stored image-pixel box, divided by the stored canvas size and multiplied
 * by the manifest's canvas size, must give back anno's canvas-coordinate box (±1 canvas px).
 */
export async function verify(db: D1Database, plan: Plan, dump: Dump, manifests: Map<string, ManifestFacts>, sampleSize = 50, seed = 1): Promise<VerifyResult> {
  const perUser: VerifyResult['perUser'] = [];
  for (const u of plan.report.users) {
    const r = await db
      .prepare("SELECT COUNT(*) AS n FROM notes n JOIN projects p ON p.id = n.project_id WHERE p.owner_id = ? AND n.provenance = 'imported' AND n.import_batch IS NOT NULL")
      .bind(u.userId)
      .first<{ n: number }>();
    perUser.push({ uid: u.uid, userId: u.userId, expected: u.notes, actual: Number(r?.n ?? 0) });
  }
  const expectedByManifest = new Map<string, number>();
  const sourceManifest = new Map(plan.sources.map((s) => [String(s.id), String(s.source_url)]));
  const canvasSource = new Map(plan.canvases.map((c) => [String(c.id), String(c.source_id)]));
  for (const n of plan.notes) {
    const m = sourceManifest.get(canvasSource.get(String(n.canvas_id)) ?? '');
    if (m) expectedByManifest.set(m, (expectedByManifest.get(m) ?? 0) + 1);
  }
  const perManifest: VerifyResult['perManifest'] = [];
  for (const [manifest, expected] of expectedByManifest) {
    const r = await db
      .prepare("SELECT COUNT(*) AS n FROM notes n JOIN canvases c ON c.id = n.canvas_id JOIN sources s ON s.id = c.source_id WHERE s.source_url = ? AND n.import_batch IS NOT NULL")
      .bind(manifest)
      .first<{ n: number }>();
    perManifest.push({ manifest, expected, actual: Number(r?.n ?? 0) });
  }

  // Deterministic sample (LCG) over the dump's annotationPages items.
  const items = dump.annotationPages.flatMap((d) => (d.data.items ?? []).map((it) => ({ d, it })));
  let x = seed >>> 0;
  const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const picks = new Set<number>();
  while (picks.size < Math.min(sampleSize, items.length)) picks.add(Math.floor(rnd() * items.length));
  const failures: VerifyResult['sampleFailures'] = [];
  let maxErr = 0;
  let samples = 0;
  for (const i of picks) {
    const { d, it } = items[i];
    const ref = String(it.id);
    const g = geometryFromTarget(it.target);
    if (!g) continue;
    const note = await db.prepare('SELECT n.x1, n.y1, n.x2, n.y2, c.width, c.height FROM notes n JOIN canvases c ON c.id = n.canvas_id WHERE n.id = ?').bind(derivedId('note', ref)).first<{ x1: number; y1: number; x2: number; y2: number; width: number; height: number }>();
    if (!note) {
      const skipped = !plan.report.users.some((u) => u.uid === d.data.userId);
      if (!skipped) failures.push({ sourceRef: ref, reason: 'missing in DB' });
      continue;
    }
    samples++;
    const facts = manifests.get(d.data.manifestId)?.canvases.find((c) => c.id === d.data.canvasId);
    const cw = facts?.canvasWidth ?? note.width;
    const ch = facts?.canvasHeight ?? note.height;
    const back = [note.x1 * cw / note.width, note.y1 * ch / note.height, note.x2 * cw / note.width, note.y2 * ch / note.height];
    const want = g.geometry.shape === 'rect' ? g.geometry.b : [
      Math.min(...g.geometry.points.map((p) => p[0])), Math.min(...g.geometry.points.map((p) => p[1])),
      Math.max(...g.geometry.points.map((p) => p[0])), Math.max(...g.geometry.points.map((p) => p[1])),
    ];
    // Integer bbox in image pixels: allow one image pixel of rounding, expressed in canvas px.
    const tol = Math.max(cw / note.width, ch / note.height, 1) + 1e-9;
    const err = Math.max(...back.map((v, k) => Math.abs(v - want[k])));
    maxErr = Math.max(maxErr, err);
    if (err > tol) failures.push({ sourceRef: ref, reason: `bbox off by ${err.toFixed(2)} canvas px` });
  }
  const ok = failures.length === 0 && perUser.every((u) => u.expected === u.actual) && perManifest.every((m) => m.expected === m.actual);
  return { perUser, perManifest, samples, sampleFailures: failures, maxErrorCanvasPx: Math.round(maxErr * 1000) / 1000, ok };
}
