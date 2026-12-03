import { describe, expect, it } from 'vitest';

import { fitBoundsOf, formatKm, haversineKm, initialSelection, keyCommand, spaceAction } from './geo-ui';

const cand = (n: number, dict = 'd', id = String(n)) => ({ n, body: 'x', dict, id, lat: 34, lon: 135, from_point_km: 1 });

describe('keyCommand', () => {
  it('maps the design table', () => {
    expect(keyCommand({ key: ' ' }, 2)).toEqual({ type: 'accept' });
    expect(keyCommand({ key: 'p' }, 0)).toEqual({ type: 'place' });
    expect(keyCommand({ key: 'K' }, 0)).toEqual({ type: 'keep_c' });
    expect(keyCommand({ key: 'n' }, 0)).toEqual({ type: 'none' });
    expect(keyCommand({ key: 'u' }, 0)).toEqual({ type: 'undo' });
    expect(keyCommand({ key: 'f' }, 0)).toEqual({ type: 'former' });
  });
  it('selects only numbers that exist, up to 6', () => {
    expect(keyCommand({ key: '2' }, 3)).toEqual({ type: 'select', n: 2 });
    expect(keyCommand({ key: '4' }, 3)).toBeNull();
    expect(keyCommand({ key: '7' }, 9)).toBeNull();
    expect(keyCommand({ key: '6' }, 9)).toEqual({ type: 'select', n: 6 });
  });
  it('ignores typing in a field and modifier keys', () => {
    expect(keyCommand({ key: 'n', inField: true }, 1)).toBeNull();
    expect(keyCommand({ key: 'p', metaKey: true }, 1)).toBeNull();
    expect(keyCommand({ key: 'k', ctrlKey: true }, 1)).toBeNull();
  });
});

describe('initialSelection', () => {
  it('keeps the chosen candidate, else the first', () => {
    const candidates = [cand(1, 'a', 'x'), cand(2, 'b', 'y')];
    expect(initialSelection({ candidates, source: 'geolod:b/y' })).toBe(2);
    expect(initialSelection({ candidates, source: 'manual' })).toBe(1);
    expect(initialSelection({ candidates: [], source: null })).toBeNull();
  });
});

describe('spaceAction', () => {
  const base = { pending: null, selected: null, candidates: [cand(1), cand(2)], hasC: true };
  it('prefers a placed point, then the selected candidate', () => {
    expect(spaceAction({ ...base, pending: { lat: 1, lon: 2 }, selected: 1 })).toEqual({ type: 'manual', lat: 1, lon: 2 });
    expect(spaceAction({ ...base, selected: 2 })).toEqual({ type: 'accept', n: 2 });
  });
  it('falls back to the C point, then to no point', () => {
    expect(spaceAction({ ...base, candidates: [] })).toEqual({ type: 'keep_c' });
    expect(spaceAction({ ...base, candidates: [], hasC: false })).toEqual({ type: 'none' });
  });
});

describe('fitBoundsOf', () => {
  it('is null without points', () => expect(fitBoundsOf([])).toBeNull());
  it('widens a single point to the minimum span', () => {
    const b = fitBoundsOf([{ lat: 35, lon: 135 }])!;
    expect(b.ne.lat - b.sw.lat).toBeCloseTo(0.01, 9);
    expect(b.ne.lon - b.sw.lon).toBeCloseTo(0.01, 9);
    expect((b.ne.lat + b.sw.lat) / 2).toBeCloseTo(35, 9);
  });
  it('covers all points when they are far apart', () => {
    const b = fitBoundsOf([{ lat: 34, lon: 135 }, { lat: 35, lon: 136.5 }])!;
    expect(b.sw).toEqual({ lat: 34, lon: 135 });
    expect(b.ne).toEqual({ lat: 35, lon: 136.5 });
  });
});

describe('distance', () => {
  it('one degree of latitude is about 111 km', () => {
    expect(haversineKm({ lat: 35, lon: 135 }, { lat: 36, lon: 135 })).toBeCloseTo(111.2, 0);
  });
  it('formats metres under 1 km', () => {
    expect(formatKm(0.8449)).toBe('845 m');
    expect(formatKm(1.134)).toBe('1.13 km');
  });
});
