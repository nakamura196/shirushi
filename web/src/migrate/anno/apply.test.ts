import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestRepo, type TestRepo } from '@/storage/testing/harness';

import { applyPlan, readStudioState, rollbackBatch, verify, type LedgerEntry } from './apply';
import type { Dump } from './dump';
import { FIX_BASE, makeFixture } from './fixture';
import type { ManifestFacts } from './manifest';
import { fixtureFetch, interestFromDump, prefetch } from './prefetch';
import { buildPlan, candidateManifests, type Plan } from './transform';

let dir: string;
let manifests: Map<string, ManifestFacts>;
let t: TestRepo;
let db: D1Database;
let ledger: LedgerEntry[];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'anno-apply-'));
  const fx = makeFixture();
  const interest = interestFromDump(fx.dump.annotationPages, fx.dump.annotations);
  manifests = await prefetch([...interest.keys()], { cacheDir: dir, fetch: fixtureFetch(fx.site, FIX_BASE), canvasesOfInterest: interest, pauseMs: 0 });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(async () => {
  t = createTestRepo();
  db = t.db as unknown as D1Database;
  ledger = [];
  await t.repo.upsertGoogleUser({ googleSub: 'google-bob', email: 'bob@fixture.invalid', name: 'Bob', picture: null });
});

async function plan(dump: Dump, batch: string, since?: string): Promise<Plan> {
  const s = await readStudioState(db, candidateManifests(dump), dump.apiKeys.map((k) => k.data.keyHash));
  return buildPlan({ dump, batch, now: '2026-11-16T00:00:00.000Z', manifests, ...s, options: { since } });
}
const count = async (table: string) => Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n);
const onLedger = (e: LedgerEntry[]) => ledger.push(...e);

describe('applyPlan', () => {
  it('dry run counts rows and estimates rows written from the target indexes, writing nothing', async () => {
    const p = await plan(makeFixture().dump, 'b1');
    const r = await applyPlan(db, p, { dryRun: true });
    expect(r.tables.notes).toMatchObject({ planned: 16, insert: 16 });
    expect(r.indexes.notes).toBe(2); // primary key autoindex + idx_notes_canvas
    const expected = Object.entries({ users: 2, projects: 3, project_members: 3, sources: 4, canvases: 6, notes: 16, api_keys: 2 })
      .reduce((a, [tb, n]) => a + n * (1 + (r.indexes[tb] ?? 0)), 0);
    expect(r.estimatedRowsWritten).toBe(expected);
    expect(await count('notes')).toBe(0);
  });

  it('writes the plan, then a re-run is a no-op; verify passes', async () => {
    const dump = makeFixture().dump;
    const p = await plan(dump, 'b1');
    const r = await applyPlan(db, p, { onLedger });
    expect(r.warnings).toEqual([]);
    expect(await count('notes')).toBe(16);
    expect(await count('canvases')).toBe(6);
    expect(await count('users')).toBe(3);
    expect(ledger.filter((e) => e.op === 'insert')).toHaveLength(36);

    // The app reads them back through the normal repository.
    const p2 = await plan(dump, 'b1');
    const again = await applyPlan(db, p2);
    expect(Object.values(again.tables).every((x) => x.insert === 0)).toBe(true);
    expect(again.estimatedRowsWritten).toBe(0);

    const v = await verify(db, p, dump, manifests, 30);
    expect(v.sampleFailures).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.samples).toBeGreaterThan(5);
  });

  it('writes personal_of (migration 0033)', async () => {
    const p = await plan(makeFixture().dump, 'b1');
    const r = await applyPlan(db, p);
    expect(r.warnings).toEqual([]);
    expect(await count('projects WHERE personal_of = owner_id')).toBe(3);
    // A re-plan then reuses those personal projects.
    expect((await plan(makeFixture().dump, 'b2')).projects).toHaveLength(0);
  });

  it('warns, and still writes, when the target lacks personal_of (0033 not applied)', async () => {
    await db.prepare('DROP INDEX idx_projects_personal').run();
    await db.prepare('ALTER TABLE projects DROP COLUMN personal_of').run();
    const r = await applyPlan(db, await plan(makeFixture().dump, 'b1'));
    expect(r.warnings[0]).toMatch(/personal_of is missing/);
    expect(await count('projects')).toBe(3);
  });

  it('api key hash owned by another Studio user is refused', async () => {
    const other = await t.repo.upsertGoogleUser({ googleSub: 'g-x', email: 'x@fixture.invalid', name: 'X', picture: null });
    await t.repo.createApiKey(other.id, 'mine', 'sh_x', 'a'.repeat(64));
    const p = await plan(makeFixture().dump, 'b1');
    expect(p.report.apiKeys.conflicts).toBe(1);
    await applyPlan(db, p);
    expect(await count("api_keys WHERE prefix = 'anno'")).toBe(1);
  });

  it('delta: insert new, update changed, delete gone; a note edited in Studio is left alone', async () => {
    const fx = makeFixture();
    await applyPlan(db, await plan(fx.dump, 'b1'), { onLedger });
    const since = '2026-11-12T00:00:00.000Z';

    // Edits in anno after `since`: c2 shard 1 loses an item and changes one; c1 gets a new item.
    const fx2 = makeFixture();
    const s1 = fx2.dump.annotationPages[2];
    s1.updateTime = '2026-11-15T00:00:00.000Z';
    s1.data.items = [{ ...s1.data.items![1], body: { type: 'TextualBody', value: 'changed' }, modified: { __type: 'timestamp', value: '2026-11-15T00:00:00.000Z' } }];
    const p0 = fx2.dump.annotationPages[0];
    p0.updateTime = '2026-11-15T00:00:00.000Z';
    p0.data.items = [...p0.data.items!, { ...p0.data.items![1], id: `${p0.id}:new`, body: { type: 'TextualBody', value: 'new one' } }];
    // Bob's only shard was removed in anno.
    fx2.dump.annotationPages.splice(5, 1);

    // Someone edited one of the c2 notes in Studio after the import.
    const c2note = (await db.prepare("SELECT id FROM notes WHERE body = '<span>s0-0</span>'").first<{ id: string }>())!.id;
    const shard0 = fx2.dump.annotationPages[1];
    shard0.updateTime = '2026-11-15T00:00:00.000Z';
    shard0.data.items = shard0.data.items!.slice(1); // anno deleted it too → conflict, keep Studio's edit
    await db.prepare("UPDATE notes SET body = 'edited in Studio', updated_at = '2026-11-14T00:00:00.000Z' WHERE id = ?").bind(c2note).run();

    const d = await plan(fx2.dump, 'd1', since);
    const r = await applyPlan(db, d, { onLedger });
    expect(r.tables.notes).toMatchObject({ insert: 1, update: 1, delete: 2, conflicts: 1 });
    expect(await count("notes WHERE body = 'new one'")).toBe(1);
    expect(await count("notes WHERE body = 'changed'")).toBe(1);
    expect(await count("notes WHERE body = 'edited in Studio'")).toBe(1);
    expect(await count("notes WHERE body = 'bob on the same canvas'")).toBe(0);

    // Rolling back the delta restores the state after b1 (Studio's edit included).
    const rb = await rollbackBatch(db, 'd1', ledger);
    expect(rb.restored).toBe(3);
    expect(await count('notes')).toBe(16);
    expect(await count("notes WHERE body = 'bob on the same canvas'")).toBe(1);
    expect(await count("notes WHERE body = 'changed'")).toBe(0);
  });

  it('rollback with the ledger removes everything the batch created, keeps pre-existing users', async () => {
    await applyPlan(db, await plan(makeFixture().dump, 'b1'), { onLedger });
    const r = await rollbackBatch(db, 'b1', ledger);
    expect(r.deleted).toMatchObject({ notes: 16, canvases: 6, sources: 4, projects: 3, project_members: 3, users: 2, api_keys: 2 });
    for (const tb of ['notes', 'canvases', 'sources', 'projects', 'project_members', 'api_keys']) expect(await count(tb)).toBe(0);
    expect(await count('users')).toBe(1);
  });

  it('rollback without a ledger uses the DB markers', async () => {
    await applyPlan(db, await plan(makeFixture().dump, 'b1'));
    const r = await rollbackBatch(db, 'b1', null);
    expect(r.deleted).toMatchObject({ notes: 16, canvases: 6, sources: 4 });
  });
});
