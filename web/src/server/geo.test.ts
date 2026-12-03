/**
 * Place-point review API (docs/design/geo-review.md): import, list, save with the stale check, claims, geo-next, export, access.
 * All data is invented.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/storage', () => ({
  getRepository: async () => (await import('@/lib/testing/route-harness')).routeState.repo,
}));
vi.mock('@/auth/session', () => ({
  readSession: async () => ({
    userId: (await import('@/lib/testing/route-harness')).routeState.userId,
    sessionVersion: 0,
  }),
}));

import { call, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedUser } from '@/storage/testing/harness';
import type { User } from '@/storage/types';
import { GET as getItem, PATCH as patchItem } from './routes/api/v1/geo-items/[id]/route';
import { DELETE as releaseClaim, POST as takeClaim } from './routes/api/v1/geo-items/[id]/claim/route';
import { GET as listItems, POST as importItems } from './routes/api/v1/projects/[id]/geo-items/route';
import { POST as next } from './routes/api/v1/projects/[id]/geo-next/route';
import { GET as exportJsonl } from './routes/api/v1/projects/[id]/geo-export/route';
import { GET as progress } from './routes/api/v1/projects/[id]/geo-progress/route';

let t: RouteTest;
let pid: string;
let editor: User;
let outsider: User;

const row = (key: string, grp: string, seq: number, status: string, o: Record<string, unknown> = {}) => ({
  item_key: key, grp, seq, name: `Testdera ${key}`, detail: 'invented', terms: ['T'],
  c_lat: 35, c_lon: 135,
  candidates: [{ n: 1, body: 'Testdera', dict: 'poi', id: `p${seq}`, lat: 35.5, lon: 135.5, from_point_km: 1.2 }],
  auto_status: status, auto_lat: 35.5, auto_lon: 135.5, auto_source: `geolod:poi/p${seq}`,
  ...o,
});
const SAMPLE = [
  row('v5-0001', 'v5', 1, 'decided'),
  row('v5-0002', 'v5', 2, 'multiple'),
  row('v5-0003', 'v5', 3, 'decided'),
  row('v6-0001', 'v6', 4, 'none', { candidates: [], auto_lat: null, auto_lon: null, auto_source: null }),
];
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

async function importRaw(text: string) {
  // JSONL goes in as text, so the harness's JSON body helper is bypassed.
  const req = new Request('https://test.invalid/x', { method: 'POST', headers: { 'content-type': 'application/x-ndjson' }, body: text });
  const res = await importItems(req, { params: Promise.resolve({ id: pid }) });
  return { status: res.status, body: await res.json() };
}
const items = async (query: Record<string, string> = {}) =>
  (await callJson(listItems, { params: { id: pid }, query })).body.items as any[];
const byKey = async (key: string) => (await items()).find((i) => i.itemKey === key);

beforeEach(async () => {
  t = await createRouteTest();
  pid = t.project.id;
  await t.repo.updateProject(pid, { workflow: 'geo', visibility: 'private' } as never);
  editor = await seedUser(t.repo, 'ed', 'Editor');
  outsider = await seedUser(t.repo, 'out', 'Outsider');
  await t.repo.setMemberRole(pid, editor.id, 'editor');
  t.as(t.owner);
});

describe('access', () => {
  it('only the owner imports (a lower role gets 404 like everywhere); a non-member cannot see anything', async () => {
    t.as(editor);
    expect((await importRaw(jsonl(SAMPLE))).status).toBe(404);
    t.as(t.owner);
    expect((await importRaw(jsonl(SAMPLE))).status).toBe(200);
    t.as(outsider);
    expect((await callJson(listItems, { params: { id: pid } })).status).toBe(404);
    t.as(t.owner);
    const id = (await items())[0].id;
    t.as(outsider);
    expect((await callJson(getItem, { params: { id } })).status).toBe(404);
    expect((await callJson(takeClaim, { params: { id }, method: 'POST', body: {} })).status).toBe(404);
  });

  it('refuses a project that is not a geo project', async () => {
    await t.repo.updateProject(pid, { workflow: null } as never);
    expect((await callJson(listItems, { params: { id: pid } })).status).toBe(400);
  });
});

describe('import', () => {
  it('inserts, lists in seq order, filters by status and grp', async () => {
    expect((await importRaw(jsonl(SAMPLE))).body).toEqual({ inserted: 4, updated: 0, keptFixed: 0 });
    expect((await items()).map((i) => i.itemKey)).toEqual(['v5-0001', 'v5-0002', 'v5-0003', 'v6-0001']);
    expect((await items({ status: 'decided' })).map((i) => i.itemKey)).toEqual(['v5-0001', 'v5-0003']);
    expect((await items({ grp: 'v6' })).map((i) => i.itemKey)).toEqual(['v6-0001']);
    expect((await callJson(listItems, { params: { id: pid }, query: { status: 'bogus' } })).status).toBe(400);
    const first = await byKey('v5-0001');
    expect(first).toMatchObject({ lat: 35.5, lon: 135.5, source: 'geolod:poi/p1', provenance: 'imported', revision: 0 });
  });

  it('rejects the whole file when one row is bad, and duplicate keys', async () => {
    const bad = await importRaw(jsonl([SAMPLE[0], { ...SAMPLE[1], name: '' }]));
    expect(bad.status).toBe(400);
    expect(await items()).toHaveLength(0);
    expect((await importRaw(jsonl([SAMPLE[0], SAMPLE[0]]))).status).toBe(400);
  });

  it('re-import keeps reviewed rows and refreshes auto_* and candidates', async () => {
    await importRaw(jsonl(SAMPLE));
    const a = await byKey('v5-0001');
    t.as(editor);
    await callJson(patchItem, { params: { id: a.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'manual', lat: 34.5, lon: 135.25, note: 'mine' } });
    t.as(t.owner);
    const again = [
      row('v5-0001', 'v5', 1, 'multiple', { auto_lat: 36, auto_lon: 136, auto_source: 'geolod:poi/new', candidates: [] }),
      row('v5-0002', 'v5', 2, 'multiple', { auto_lat: 36, auto_lon: 136, auto_source: 'geolod:poi/new' }),
    ];
    expect((await importRaw(jsonl(again))).body).toEqual({ inserted: 0, updated: 2, keptFixed: 1 });
    expect(await byKey('v5-0001')).toMatchObject({
      lat: 34.5, lon: 135.25, source: 'manual', note: 'mine', provenance: 'fixed', revision: 1,
      autoLat: 36, autoSource: 'geolod:poi/new', candidates: [],
    });
    // an unreviewed row follows the new automatic choice
    expect(await byKey('v5-0002')).toMatchObject({ lat: 36, lon: 136, source: 'geolod:poi/new', provenance: 'imported' });
  });
});

describe('save (PATCH)', () => {
  beforeEach(async () => {
    await importRaw(jsonl(SAMPLE));
  });

  it('accept, keep C, no point, manual, undo; each save bumps the revision and records who', async () => {
    t.as(editor);
    const it1 = await byKey('v5-0001');
    const patch = (body: object) => callJson(patchItem, { params: { id: it1.id }, method: 'PATCH', body });
    let r = await patch({ expect: { revision: 0 }, action: 'accept', n: 1 });
    expect(r.body.item).toMatchObject({ source: 'geolod:poi/p1', provenance: 'fixed', revision: 1, updatedBy: editor.id });
    r = await patch({ expect: { revision: 1 }, action: 'keep_c' });
    expect(r.body.item).toMatchObject({ lat: 35, lon: 135, source: 'c_point', revision: 2 });
    r = await patch({ expect: { revision: 2 }, action: 'none', site: 'former' });
    expect(r.body.item).toMatchObject({ lat: null, lon: null, source: null, site: 'former', revision: 3 });
    r = await patch({ expect: { revision: 3 }, action: 'manual', lat: 34.1, lon: 135.9 });
    expect(r.body.item).toMatchObject({ lat: 34.1, lon: 135.9, source: 'manual' });
    r = await patch({ expect: { revision: 4 }, action: 'undo' });
    expect(r.body.item).toMatchObject({ lat: 35.5, lon: 135.5, source: 'geolod:poi/p1', provenance: 'imported', site: null, revision: 5 });
  });

  it('validation: range, candidate, missing expect, unknown action', async () => {
    const it1 = await byKey('v5-0001');
    const patch = (body: object) => callJson(patchItem, { params: { id: it1.id }, method: 'PATCH', body });
    expect((await patch({ expect: { revision: 0 }, action: 'manual', lat: 95, lon: 0 })).status).toBe(400);
    expect((await patch({ expect: { revision: 0 }, action: 'accept', n: 9 })).status).toBe(400);
    expect((await patch({ action: 'none' })).status).toBe(400);
    expect((await patch({ expect: { revision: 0 }, action: 'zap' })).status).toBe(400);
    expect((await byKey('v5-0001')).revision).toBe(0);
  });

  it('a stale revision answers 409 with the current item and who changed it, and writes nothing', async () => {
    const it1 = await byKey('v5-0001');
    t.as(editor);
    await callJson(patchItem, { params: { id: it1.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'none' } });
    t.as(t.owner);
    const r = await callJson(patchItem, { params: { id: it1.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'manual', lat: 1, lon: 2 } });
    expect(r.status).toBe(409);
    expect(r.body.current).toMatchObject({ lat: null, revision: 1, updatedBy: editor.id });
    expect(r.body.updatedByName).toBe('Editor');
    expect(await byKey('v5-0001')).toMatchObject({ lat: null, source: null, revision: 1 });
  });

  it('the conditional UPDATE itself refuses a stale write (race between check and write)', async () => {
    const it1 = await byKey('v5-0001');
    const v = { lat: 1, lon: 2, source: 'manual', site: null, note: null, provenance: 'fixed' as const };
    expect((await t.repo.saveGeoItem(it1.id, 0, v, t.owner.id)).ok).toBe(true);
    const r = await t.repo.saveGeoItem(it1.id, 0, { ...v, lat: 9 }, editor.id);
    expect(r.ok).toBe(false);
    expect(r.item).toMatchObject({ lat: 1, revision: 1 });
  });
});

describe('claims', () => {
  let id: string;
  beforeEach(async () => {
    await importRaw(jsonl(SAMPLE));
    id = (await byKey('v5-0001')).id;
  });
  const take = (u: User) => {
    t.as(u);
    return callJson(takeClaim, { params: { id }, method: 'POST', body: {} });
  };

  it('is taken, refused while another person holds a live one, refreshed by the holder', async () => {
    expect((await take(editor)).body.mine).toBe(true);
    const r = await take(t.owner);
    expect(r.body.mine).toBe(false);
    expect(r.body.holder).toMatchObject({ userId: editor.id, name: 'Editor' });
    expect((await take(editor)).body.mine).toBe(true);
    expect((await callJson(getItem, { params: { id } })).body.claim.userId).toBe(editor.id);
  });

  it('an expired claim can be taken; only the holder releases', async () => {
    await take(editor);
    await t.db.prepare("UPDATE geo_claims SET claimed_at = '2000-01-01T00:00:00Z'").run();
    expect((await take(t.owner)).body.mine).toBe(true);
    t.as(editor);
    await callJson(releaseClaim, { params: { id }, method: 'DELETE' });
    expect((await take(editor)).body.mine).toBe(false);
    t.as(t.owner);
    await callJson(releaseClaim, { params: { id }, method: 'DELETE' });
    expect((await take(editor)).body.mine).toBe(true);
  });
});

describe('geo-next', () => {
  beforeEach(async () => {
    await importRaw(jsonl(SAMPLE));
  });
  const nextKey = async (u: User, status?: string) => {
    t.as(u);
    const r = await callJson(next, { params: { id: pid }, method: 'POST', query: status ? { status } : {} });
    return r.body.itemId ? (await items()).find((i) => i.id === r.body.itemId).itemKey : null;
  };

  it('goes volume -> seq order and hands two people different items', async () => {
    expect(await nextKey(editor)).toBe('v5-0001');
    expect(await nextKey(t.owner)).toBe('v5-0002');
    // returning to my own live claim first
    expect(await nextKey(editor)).toBe('v5-0001');
  });

  it('respects the status filter and skips reviewed items', async () => {
    expect(await nextKey(t.owner, 'none')).toBe('v6-0001');
    const a = await byKey('v5-0001');
    await callJson(patchItem, { params: { id: a.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'accept', n: 1 } });
    expect(await nextKey(editor, 'decided')).toBe('v5-0003');
    expect(await nextKey(editor, 'partial')).toBeNull();
  });

  it('stays inside one volume when grp is given (a volume card on the entry page)', async () => {
    t.as(editor);
    const pick = async (query: Record<string, string>) => {
      const r = await callJson(next, { params: { id: pid }, method: 'POST', query });
      return r.body.itemId ? (await items()).find((i) => i.id === r.body.itemId).itemKey : null;
    };
    expect(await pick({ grp: 'v6' })).toBe('v6-0001');
    expect(await pick({ grp: 'v6', status: 'decided' })).toBeNull();
    expect(await pick({ grp: 'v9' })).toBeNull();
  });

  it('takes an expired claim, and returns null when everything is done or held', async () => {
    expect(await nextKey(editor, 'none')).toBe('v6-0001');
    expect(await nextKey(t.owner, 'none')).toBeNull();
    await t.db.prepare("UPDATE geo_claims SET claimed_at = '2000-01-01T00:00:00Z'").run();
    expect(await nextKey(t.owner, 'none')).toBe('v6-0001');
  });
});

describe('export and progress', () => {
  it('exports the listed fields; changed means lat/lon/source differ from auto', async () => {
    await importRaw(jsonl(SAMPLE));
    const [a, b, c] = [await byKey('v5-0001'), await byKey('v5-0002'), await byKey('v5-0003')];
    await callJson(patchItem, { params: { id: a.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'accept', n: 1 } });
    await callJson(patchItem, { params: { id: b.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'manual', lat: 34, lon: 135, note: 'moved' } });
    await callJson(patchItem, { params: { id: c.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'none' } });
    const res = await call(exportJsonl, { params: { id: pid } });
    expect(res.headers.get('content-type')).toContain('ndjson');
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(Object.keys(lines[0])).toEqual(['item_key', 'lat', 'lon', 'source', 'site', 'note', 'auto_status', 'auto_source', 'changed', 'updated_by', 'updated_at']);
    expect(lines.map((l) => [l.item_key, l.changed])).toEqual([['v5-0001', false], ['v5-0002', true], ['v5-0003', true], ['v6-0001', false]]);
    expect(lines[1]).toMatchObject({ source: 'manual', note: 'moved', auto_status: 'multiple', updated_by: t.owner.id });
    expect(lines[3]).toMatchObject({ updated_by: null, updated_at: null });
  });

  it('counts from the rows', async () => {
    await importRaw(jsonl(SAMPLE));
    const a = await byKey('v5-0001');
    const c = await byKey('v5-0003');
    await callJson(patchItem, { params: { id: a.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'accept', n: 1 } });
    await callJson(patchItem, { params: { id: c.id }, method: 'PATCH', body: { expect: { revision: 0 }, action: 'none' } });
    const p = (await callJson(progress, { params: { id: pid } })).body;
    expect(p).toMatchObject({ total: 4, checked: 2, asIs: 1, changed: 0, noPoint: 1, today: 2, mine: { today: 2, week: 2, total: 2 } });
    expect(p.users[0]).toMatchObject({ userId: t.owner.id, name: '所有者', total: 2 });
    expect(p.groups.map((g: any) => [g.grp, g.total, g.checked])).toEqual([['v5', 3, 2], ['v6', 1, 0]]);
  });
});
