/**
 * Place-point review (workflow 'geo'), pure rules: import-row validation, what each save action does to a point,
 * and the entry-page counts (docs/design/geo-review.md). No I/O here; storage/d1/geo.ts writes the results.
 */
import type { GeoCandidate, GeoItem, GeoItemInput, GeoProgress, GeoProgressRow } from '@/storage/types';

export const GEO_STATUSES = ['decided', 'multiple', 'partial', 'none', 'no_point'] as const;

export class GeoInputError extends Error {}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown, what: string): number | null => {
  if (v === null || v === undefined) return null;
  if (!isNum(v)) throw new GeoInputError(`${what} must be a number`);
  return v;
};
const strOrNull = (v: unknown, what: string): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new GeoInputError(`${what} must be a string`);
  return v;
};

/** lat in [-90, 90], lon in [-180, 180]. Both or neither. */
export function checkPoint(lat: number | null, lon: number | null, what: string): void {
  if ((lat === null) !== (lon === null)) throw new GeoInputError(`${what}: lat and lon must be given together`);
  if (lat !== null && lon !== null) {
    if (lat < -90 || lat > 90) throw new GeoInputError(`${what}: lat must be between -90 and 90`);
    if (lon < -180 || lon > 180) throw new GeoInputError(`${what}: lon must be between -180 and 180`);
  }
}

/** One line of the import JSONL, already parsed. Throws GeoInputError with the reason. */
export function parseGeoImportRow(raw: unknown): GeoItemInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new GeoInputError('row must be an object');
  const r = raw as Record<string, unknown>;
  for (const k of ['item_key', 'grp', 'name'] as const) {
    if (typeof r[k] !== 'string' || !r[k]) throw new GeoInputError(`${k} is required`);
  }
  if (!Number.isInteger(r.seq)) throw new GeoInputError('seq must be an integer');
  const terms = r.terms ?? [];
  if (!Array.isArray(terms) || terms.some((t) => typeof t !== 'string')) {
    throw new GeoInputError('terms must be an array of strings');
  }
  const candRaw = r.candidates ?? [];
  if (!Array.isArray(candRaw)) throw new GeoInputError('candidates must be an array');
  const candidates: GeoCandidate[] = candRaw.map((c, i) => {
    if (!c || typeof c !== 'object') throw new GeoInputError(`candidates[${i}] must be an object`);
    const o = c as Record<string, unknown>;
    if (!isNum(o.lat) || !isNum(o.lon)) throw new GeoInputError(`candidates[${i}] needs lat and lon`);
    checkPoint(o.lat, o.lon, `candidates[${i}]`);
    return {
      n: Number.isInteger(o.n) ? (o.n as number) : i + 1,
      body: strOrNull(o.body, 'candidates.body') ?? '',
      dict: strOrNull(o.dict, 'candidates.dict') ?? '',
      id: o.id === undefined || o.id === null ? '' : String(o.id),
      lat: o.lat,
      lon: o.lon,
      from_point_km: numOrNull(o.from_point_km, 'candidates.from_point_km'),
    };
  });
  const status = strOrNull(r.auto_status, 'auto_status');
  if (status !== null && !(GEO_STATUSES as readonly string[]).includes(status)) {
    throw new GeoInputError(`auto_status must be one of ${GEO_STATUSES.join(' / ')}`);
  }
  const cLat = numOrNull(r.c_lat, 'c_lat');
  const cLon = numOrNull(r.c_lon, 'c_lon');
  const autoLat = numOrNull(r.auto_lat, 'auto_lat');
  const autoLon = numOrNull(r.auto_lon, 'auto_lon');
  checkPoint(cLat, cLon, 'c point');
  checkPoint(autoLat, autoLon, 'auto point');
  return {
    itemKey: r.item_key as string,
    grp: r.grp as string,
    seq: r.seq as number,
    name: r.name as string,
    detail: strOrNull(r.detail, 'detail'),
    terms: terms as string[],
    cLat,
    cLon,
    candidates,
    autoStatus: status,
    autoLat,
    autoLon,
    autoSource: strOrNull(r.auto_source, 'auto_source'),
  };
}

// ---------- save actions ----------

export type GeoAction = 'accept' | 'manual' | 'keep_c' | 'none' | 'undo' | 'meta';
export const GEO_ACTIONS: readonly GeoAction[] = ['accept', 'manual', 'keep_c', 'none', 'undo', 'meta'];

export interface GeoSaveInput {
  action: GeoAction;
  /** accept: candidate number (candidates[].n) */
  n?: number;
  /** manual: clicked point */
  lat?: number;
  lon?: number;
  /** undefined = leave as it is */
  site?: 'former' | null;
  note?: string | null;
}

/** The columns a save writes. */
export interface GeoValues {
  lat: number | null;
  lon: number | null;
  source: string | null;
  site: string | null;
  note: string | null;
  provenance: 'imported' | 'fixed';
}

/** What the item becomes after `input`. Throws GeoInputError for a bad request. */
export function applyGeoAction(item: GeoItem, input: GeoSaveInput): GeoValues {
  const v: GeoValues = {
    lat: item.lat,
    lon: item.lon,
    source: item.source,
    site: item.site,
    note: item.note,
    provenance: item.provenance,
  };
  switch (input.action) {
    case 'accept': {
      const c = item.candidates.find((x) => x.n === input.n);
      if (!c) throw new GeoInputError('no such candidate');
      Object.assign(v, { lat: c.lat, lon: c.lon, source: `geolod:${c.dict}/${c.id}`, provenance: 'fixed' });
      break;
    }
    case 'manual': {
      if (!isNum(input.lat) || !isNum(input.lon)) throw new GeoInputError('manual needs lat and lon');
      checkPoint(input.lat, input.lon, 'point');
      Object.assign(v, { lat: input.lat, lon: input.lon, source: 'manual', provenance: 'fixed' });
      break;
    }
    case 'keep_c': {
      if (item.cLat === null || item.cLon === null) throw new GeoInputError('this item has no current (C) point');
      Object.assign(v, { lat: item.cLat, lon: item.cLon, source: 'c_point', provenance: 'fixed' });
      break;
    }
    case 'none':
      Object.assign(v, { lat: null, lon: null, source: null, provenance: 'fixed' });
      break;
    case 'undo':
      Object.assign(v, { lat: item.autoLat, lon: item.autoLon, source: item.autoSource, site: null, provenance: 'imported' });
      break;
    case 'meta':
      break;
    default:
      throw new GeoInputError(`action must be one of ${GEO_ACTIONS.join(' / ')}`);
  }
  if (input.site !== undefined) {
    if (input.site !== null && input.site !== 'former') throw new GeoInputError("site must be 'former' or null");
    v.site = input.site;
  }
  if (input.note !== undefined) {
    if (input.note !== null && typeof input.note !== 'string') throw new GeoInputError('note must be a string or null');
    if (input.note && input.note.length > 2000) throw new GeoInputError('note is too long');
    v.note = input.note || null;
  }
  return v;
}

const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-9);

/** Export's `changed`: lat/lon/source differ from what the script chose. */
export function geoChanged(r: Pick<GeoItem, 'lat' | 'lon' | 'source' | 'autoLat' | 'autoLon' | 'autoSource'>): boolean {
  return !same(r.lat, r.autoLat) || !same(r.lon, r.autoLon) || (r.source ?? null) !== (r.autoSource ?? null);
}

// ---------- entry-page counts ----------

/** Japan-time date ('YYYY-MM-DD') of an ISO instant. */
export const jstDay = (iso: string): string => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

/** Monday of the week containing `day`. */
export function weekStartOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7))).toISOString().slice(0, 10);
}

/**
 * Counts from the item rows (no tally table). A checked item is exactly one of: no point, changed, accepted as is.
 * `today` is a Japan-time date; `me` is the viewer's user id.
 */
export function geoProgress(rows: GeoProgressRow[], today: string, me: string | null): GeoProgress {
  const week = weekStartOf(today);
  const out: GeoProgress = {
    total: rows.length,
    checked: 0,
    asIs: 0,
    changed: 0,
    noPoint: 0,
    today: 0,
    mine: { today: 0, week: 0, total: 0 },
    users: [],
    groups: [],
  };
  const groups = new Map<string, GeoProgress['groups'][number]>();
  const users = new Map<string, { userId: string; today: number; week: number; total: number }>();
  for (const r of rows) {
    const g = groups.get(r.grp) ?? { grp: r.grp, total: 0, checked: 0, asIs: 0, changed: 0, noPoint: 0 };
    groups.set(r.grp, g);
    g.total++;
    if (r.provenance !== 'fixed') continue;
    const kind = r.lat === null ? 'noPoint' : geoChanged(r) ? 'changed' : 'asIs';
    out.checked++;
    g.checked++;
    out[kind]++;
    g[kind]++;
    const day = r.updatedAt ? jstDay(r.updatedAt) : null;
    const isToday = day === today;
    const inWeek = day !== null && day >= week && day <= today;
    if (isToday) out.today++;
    if (r.updatedBy) {
      const u = users.get(r.updatedBy) ?? { userId: r.updatedBy, today: 0, week: 0, total: 0 };
      users.set(r.updatedBy, u);
      u.total++;
      if (inWeek) u.week++;
      if (isToday) u.today++;
    }
  }
  out.groups = [...groups.values()].sort((a, b) => a.grp.localeCompare(b.grp, undefined, { numeric: true }));
  out.users = [...users.values()].sort((a, b) => b.total - a.total);
  const m = me ? users.get(me) : undefined;
  if (m) out.mine = { today: m.today, week: m.week, total: m.total };
  return out;
}
