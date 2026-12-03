import { describe, expect, it } from 'vitest';

import { applyGeoAction, geoChanged, geoProgress, GeoInputError, jstDay, parseGeoImportRow, weekStartOf } from './geo';
import type { GeoItem, GeoProgressRow } from '@/storage/types';

const item = (o: Partial<GeoItem> = {}): GeoItem => ({
  id: 'i1', projectId: 'p', itemKey: 'v1-0001', grp: 'v1', seq: 1, name: 'Testdera', detail: null, terms: [],
  cLat: 35, cLon: 135, autoStatus: 'multiple', autoLat: 35.1, autoLon: 135.1, autoSource: 'geolod:x/1',
  candidates: [
    { n: 1, body: 'A', dict: 'poi', id: 'a1', lat: 35.1, lon: 135.1, from_point_km: 1 },
    { n: 2, body: 'B', dict: 'place', id: 'b2', lat: 35.2, lon: 135.2, from_point_km: 2 },
  ],
  lat: 35.1, lon: 135.1, source: 'geolod:x/1', site: null, note: null, provenance: 'imported', revision: 0, updatedBy: null, updatedAt: null,
  ...o,
});

describe('parseGeoImportRow', () => {
  const ok = { item_key: 'k', grp: 'g', seq: 1, name: 'n', candidates: [{ n: 1, body: 'b', dict: 'd', id: 7, lat: 1, lon: 2, from_point_km: 0.5 }] };
  it('accepts a minimal row and normalises ids to strings', () => {
    const r = parseGeoImportRow(ok);
    expect(r.candidates[0].id).toBe('7');
    expect(r.terms).toEqual([]);
    expect(r.autoLat).toBeNull();
  });
  it('rejects bad rows', () => {
    expect(() => parseGeoImportRow({ ...ok, name: '' })).toThrow(GeoInputError);
    expect(() => parseGeoImportRow({ ...ok, seq: 1.5 })).toThrow(/seq/);
    expect(() => parseGeoImportRow({ ...ok, auto_status: 'weird' })).toThrow(/auto_status/);
    expect(() => parseGeoImportRow({ ...ok, c_lat: 91, c_lon: 0 })).toThrow(/lat/);
    expect(() => parseGeoImportRow({ ...ok, auto_lat: 1 })).toThrow(/together/);
  });
});

describe('applyGeoAction', () => {
  it('accept sets the candidate point and source', () => {
    const v = applyGeoAction(item(), { action: 'accept', n: 2 });
    expect(v).toMatchObject({ lat: 35.2, lon: 135.2, source: 'geolod:place/b2', provenance: 'fixed' });
    expect(() => applyGeoAction(item(), { action: 'accept', n: 9 })).toThrow(/candidate/);
  });
  it('manual validates the range', () => {
    expect(applyGeoAction(item(), { action: 'manual', lat: 34, lon: 136 })).toMatchObject({ source: 'manual', provenance: 'fixed' });
    expect(() => applyGeoAction(item(), { action: 'manual', lat: 91, lon: 0 })).toThrow(/lat/);
    expect(() => applyGeoAction(item(), { action: 'manual', lat: 0, lon: 181 })).toThrow(/lon/);
    expect(() => applyGeoAction(item(), { action: 'manual', lat: 1 })).toThrow(/manual/);
  });
  it('keep_c, none, undo', () => {
    expect(applyGeoAction(item(), { action: 'keep_c' })).toMatchObject({ lat: 35, lon: 135, source: 'c_point' });
    expect(() => applyGeoAction(item({ cLat: null, cLon: null }), { action: 'keep_c' })).toThrow();
    expect(applyGeoAction(item(), { action: 'none' })).toMatchObject({ lat: null, lon: null, source: null, provenance: 'fixed' });
    const undone = applyGeoAction(item({ lat: 1, lon: 2, source: 'manual', provenance: 'fixed', site: 'former' }), { action: 'undo' });
    expect(undone).toMatchObject({ lat: 35.1, lon: 135.1, source: 'geolod:x/1', provenance: 'imported', site: null });
  });
  it('site and note ride on any action; meta keeps the point', () => {
    const v = applyGeoAction(item(), { action: 'meta', site: 'former', note: 'moved' });
    expect(v).toMatchObject({ lat: 35.1, site: 'former', note: 'moved', provenance: 'imported' });
    expect(() => applyGeoAction(item(), { action: 'meta', site: 'x' as never })).toThrow(/site/);
  });
});

describe('geoChanged', () => {
  it('compares lat/lon/source with the automatic values', () => {
    expect(geoChanged(item())).toBe(false);
    expect(geoChanged(item({ lat: 35.3 }))).toBe(true);
    expect(geoChanged(item({ source: 'manual' }))).toBe(true);
    expect(geoChanged(item({ lat: null, lon: null, source: null }))).toBe(true);
  });
});

describe('dates', () => {
  it('uses Japan time and Monday weeks', () => {
    expect(jstDay('2026-11-19T16:00:00Z')).toBe('2026-11-20');
    expect(weekStartOf('2026-11-19')).toBe('2026-11-16');
    expect(weekStartOf('2026-11-22')).toBe('2026-11-16');
  });
});

describe('geoProgress', () => {
  const row = (o: Partial<GeoProgressRow>): GeoProgressRow => ({
    grp: 'v5', autoStatus: 'decided', provenance: 'imported', lat: 1, lon: 1, source: 's', autoLat: 1, autoLon: 1, autoSource: 's',
    updatedBy: null, updatedAt: null, ...o,
  });
  const rows: GeoProgressRow[] = [
    row({}),
    row({ provenance: 'fixed', updatedBy: 'u1', updatedAt: '2026-11-19T01:00:00Z' }), // as is, today
    row({ provenance: 'fixed', lat: 2, updatedBy: 'u1', updatedAt: '2026-11-17T01:00:00Z' }), // changed, this week
    row({ grp: 'v10', provenance: 'fixed', lat: null, lon: null, source: null, updatedBy: 'u2', updatedAt: '2026-11-19T02:00:00Z' }), // no point, today
    row({ grp: 'v10', provenance: 'fixed', updatedBy: 'u2', updatedAt: '2026-11-01T02:00:00Z' }), // as is, older
  ];
  it('splits checked rows into exactly one kind each', () => {
    const p = geoProgress(rows, '2026-11-19', 'u1');
    expect(p).toMatchObject({ total: 5, checked: 4, asIs: 2, changed: 1, noPoint: 1, today: 2 });
    expect(p.mine).toEqual({ today: 1, week: 2, total: 2 });
    expect(p.users.map((u) => [u.userId, u.today, u.week, u.total])).toEqual([['u1', 1, 2, 2], ['u2', 1, 1, 2]]);
  });
  it('groups in numeric order with their own counts', () => {
    const p = geoProgress(rows, '2026-11-19', null);
    expect(p.groups.map((g) => g.grp)).toEqual(['v5', 'v10']);
    expect(p.groups[1]).toMatchObject({ total: 2, checked: 2, asIs: 1, noPoint: 1 });
    expect(p.mine).toEqual({ today: 0, week: 0, total: 0 });
  });
});
