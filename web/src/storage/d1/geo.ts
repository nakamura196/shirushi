/**
 * Place-point review (workflow 'geo'): items, saves and claims (migrations/0037, docs/design/geo-review.md).
 *
 * The entry page counts geo_items directly (no tally table, about 755 rows). Writes: an import (rows x (1 + indexes)),
 * and per review one item update plus one claim row.
 */

import type { D1Database } from '@cloudflare/workers-types';

import {
  GEO_CLAIM_MINUTES,
  type GeoCandidate,
  type GeoClaim,
  type GeoItem,
  type GeoProgressRow,
  type GeoRepo,
} from '../types';
import { publicNameSql, uid } from './shared';

/** Claims newer than this are live. */
const claimFresh = () => new Date(Date.now() - GEO_CLAIM_MINUTES * 60_000).toISOString();

const json = <T>(s: unknown, fallback: T): T => {
  if (typeof s !== 'string') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

const toItem = (r: any): GeoItem => ({
  id: r.id,
  projectId: r.project_id,
  itemKey: r.item_key,
  grp: r.grp,
  seq: r.seq,
  name: r.name,
  detail: r.detail ?? null,
  terms: json<string[]>(r.terms, []),
  cLat: r.c_lat ?? null,
  cLon: r.c_lon ?? null,
  candidates: json<GeoCandidate[]>(r.candidates, []),
  autoStatus: r.auto_status ?? null,
  autoLat: r.auto_lat ?? null,
  autoLon: r.auto_lon ?? null,
  autoSource: r.auto_source ?? null,
  lat: r.lat ?? null,
  lon: r.lon ?? null,
  source: r.source ?? null,
  site: r.site ?? null,
  note: r.note ?? null,
  provenance: r.provenance === 'fixed' ? 'fixed' : 'imported',
  revision: r.revision,
  updatedBy: r.updated_by ?? null,
  updatedAt: r.updated_at ?? null,
});

const toClaim = (r: any): GeoClaim => ({
  itemId: r.item_id,
  userId: r.user_id,
  name: r.name ?? '',
  picture: r.picture ?? null,
  claimedAt: r.claimed_at,
});

/** Rows per db.batch (each statement binds 26 values; D1 allows 100 per statement, batches are chunked for size). */
const IMPORT_CHUNK = 50;

const STATUS_SQL = '(?2 IS NULL OR gi.auto_status = ?2)';

export function createGeoRepo(db: D1Database): GeoRepo {
  async function importGeoItems(projectId: string, rows: Parameters<GeoRepo['importGeoItems']>[1]) {
    const existing = new Map<string, string>();
    const have = await db.prepare('SELECT item_key, provenance FROM geo_items WHERE project_id = ?').bind(projectId).all();
    for (const r of have.results as any[]) existing.set(r.item_key, r.provenance);

    // Fixed rows keep lat/lon/source/site/note (CASE on the stored provenance); everything else is refreshed.
    // An unreviewed row's current value follows the script's latest choice.
    const keep = (col: string, auto: string | null) =>
      `${col} = CASE WHEN geo_items.provenance = 'fixed' THEN geo_items.${col} ELSE ${auto ?? 'NULL'} END`;
    const stmt = db.prepare(
      `INSERT INTO geo_items
         (id, project_id, item_key, grp, seq, name, detail, terms, c_lat, c_lon, candidates,
          auto_status, auto_lat, auto_lon, auto_source, lat, lon, source)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?13, ?14, ?15)
       ON CONFLICT (project_id, item_key) DO UPDATE SET
         grp = excluded.grp, seq = excluded.seq, name = excluded.name, detail = excluded.detail,
         terms = excluded.terms, c_lat = excluded.c_lat, c_lon = excluded.c_lon, candidates = excluded.candidates,
         auto_status = excluded.auto_status, auto_lat = excluded.auto_lat, auto_lon = excluded.auto_lon,
         auto_source = excluded.auto_source,
         ${keep('lat', 'excluded.auto_lat')}, ${keep('lon', 'excluded.auto_lon')}, ${keep('source', 'excluded.auto_source')}`,
    );
    let inserted = 0;
    let updated = 0;
    let keptFixed = 0;
    for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
      const chunk = rows.slice(i, i + IMPORT_CHUNK);
      await db.batch(
        chunk.map((r) =>
          stmt.bind(
            uid(), projectId, r.itemKey, r.grp, r.seq, r.name, r.detail, JSON.stringify(r.terms),
            r.cLat, r.cLon, JSON.stringify(r.candidates), r.autoStatus, r.autoLat, r.autoLon, r.autoSource,
          ),
        ),
      );
      for (const r of chunk) {
        const prov = existing.get(r.itemKey);
        if (prov === undefined) inserted++;
        else {
          updated++;
          if (prov === 'fixed') keptFixed++;
        }
      }
    }
    return { inserted, updated, keptFixed };
  }

  async function listGeoItems(projectId: string, filter: { status?: string | null; grp?: string | null } = {}) {
    const r = await db
      .prepare(
        `SELECT * FROM geo_items gi
          WHERE gi.project_id = ?1 AND ${STATUS_SQL} AND (?3 IS NULL OR gi.grp = ?3)
          ORDER BY gi.seq`,
      )
      .bind(projectId, filter.status ?? null, filter.grp ?? null)
      .all();
    return (r.results as any[]).map(toItem);
  }

  async function findGeoItem(id: string) {
    const r = await db.prepare('SELECT * FROM geo_items WHERE id = ?').bind(id).first();
    return r ? toItem(r) : null;
  }

  async function saveGeoItem(id: string, expectRevision: number, v: Parameters<GeoRepo['saveGeoItem']>[2], userId: string) {
    const t = new Date().toISOString();
    // One conditional UPDATE: it matches only while nobody saved since the screen read the item.
    const res = await db
      .prepare(
        `UPDATE geo_items SET lat = ?, lon = ?, source = ?, site = ?, note = ?, provenance = ?,
                revision = revision + 1, updated_by = ?, updated_at = ?
          WHERE id = ? AND revision = ?`,
      )
      .bind(v.lat, v.lon, v.source, v.site, v.note, v.provenance, userId, t, id, expectRevision)
      .run();
    const item = await findGeoItem(id);
    if (!item) throw new Error('geo item vanished');
    const wrote: number | undefined = res.meta.changes;
    if (wrote === 0) return { ok: false as const, item };
    // Fallback for drivers without meta.changes: a write moves the revision exactly one step.
    if (wrote === undefined && item.revision !== expectRevision + 1) return { ok: false as const, item };
    return { ok: true as const, item };
  }

  async function geoClaimOf(itemId: string): Promise<GeoClaim | null> {
    const r = await db
      .prepare(
        `SELECT k.item_id, k.user_id, k.claimed_at, ${publicNameSql('u')} AS name, u.picture
           FROM geo_claims k LEFT JOIN users u ON u.id = k.user_id WHERE k.item_id = ?`,
      )
      .bind(itemId)
      .first();
    return r ? toClaim(r) : null;
  }

  async function claimGeoItem(itemId: string, projectId: string, userId: string, retry = true): Promise<{ mine: boolean; holder: GeoClaim }> {
    const t = new Date().toISOString();
    // One statement: writes only when the claim is free, expired, or already mine.
    await db
      .prepare(
        `INSERT INTO geo_claims (item_id, project_id, user_id, claimed_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (item_id) DO UPDATE SET user_id = excluded.user_id, claimed_at = excluded.claimed_at
          WHERE geo_claims.user_id = excluded.user_id OR geo_claims.claimed_at < ?5`,
      )
      .bind(itemId, projectId, userId, t, claimFresh())
      .run();
    const holder = await geoClaimOf(itemId);
    // The claim can be released between the write and the read (same person reloading); try once more.
    if (!holder) {
      if (retry) return claimGeoItem(itemId, projectId, userId, false);
      return { mine: true, holder: { itemId, userId, name: '', picture: null, claimedAt: t } };
    }
    return { mine: holder.userId === userId, holder };
  }

  async function releaseGeoItem(itemId: string, userId: string) {
    await db.prepare('DELETE FROM geo_claims WHERE item_id = ? AND user_id = ?').bind(itemId, userId).run();
  }

  async function startNextGeoItem(projectId: string, userId: string, status: string | null = null, grp: string | null = null) {
    for (let k = 0; k < 5; k++) {
      const t = new Date().toISOString();
      const fresh = claimFresh();
      // Pick and claim in one statement: the next 'imported' item (volume -> seq) with no live claim by someone else;
      // my own live claim first, so "Continue" returns to where I left off. If another person's claim lands between
      // the pick and the write, the conflict clause refuses and nothing is returned; pick again.
      const r = await db
        .prepare(
          `INSERT INTO geo_claims (item_id, project_id, user_id, claimed_at)
           SELECT gi.id, gi.project_id, ?3, ?4
             FROM geo_items gi LEFT JOIN geo_claims k ON k.item_id = gi.id AND k.claimed_at >= ?5
            WHERE gi.project_id = ?1 AND gi.provenance = 'imported' AND ${STATUS_SQL}
              AND (?6 IS NULL OR gi.grp = ?6)
              AND (k.user_id IS NULL OR k.user_id = ?3)
            ORDER BY (k.user_id IS NOT NULL) DESC, gi.seq
            LIMIT 1
           ON CONFLICT (item_id) DO UPDATE SET user_id = excluded.user_id, claimed_at = excluded.claimed_at
            WHERE geo_claims.user_id = excluded.user_id OR geo_claims.claimed_at < ?5
           RETURNING item_id`,
        )
        .bind(projectId, status, userId, t, fresh, grp)
        .all();
      const id = (r.results as any[])[0]?.item_id as string | undefined;
      if (id) return id;
      // Nothing returned: either no candidate, or the write lost a race. A second look tells which.
      const left = await db
        .prepare(
          `SELECT 1 AS x FROM geo_items gi LEFT JOIN geo_claims k ON k.item_id = gi.id AND k.claimed_at >= ?4
            WHERE gi.project_id = ?1 AND gi.provenance = 'imported' AND ${STATUS_SQL}
              AND (?5 IS NULL OR gi.grp = ?5)
              AND (k.user_id IS NULL OR k.user_id = ?3) LIMIT 1`,
        )
        .bind(projectId, status, userId, fresh, grp)
        .first();
      if (!left) return null;
    }
    return null;
  }

  async function geoProgressRows(projectId: string): Promise<GeoProgressRow[]> {
    const r = await db
      .prepare(
        `SELECT grp, auto_status, provenance, lat, lon, source, auto_lat, auto_lon, auto_source, updated_by, updated_at
           FROM geo_items WHERE project_id = ?`,
      )
      .bind(projectId)
      .all();
    return (r.results as any[]).map((x) => ({
      grp: x.grp,
      autoStatus: x.auto_status ?? null,
      provenance: x.provenance === 'fixed' ? 'fixed' : 'imported',
      lat: x.lat ?? null,
      lon: x.lon ?? null,
      source: x.source ?? null,
      autoLat: x.auto_lat ?? null,
      autoLon: x.auto_lon ?? null,
      autoSource: x.auto_source ?? null,
      updatedBy: x.updated_by ?? null,
      updatedAt: x.updated_at ?? null,
    }));
  }

  return { importGeoItems, listGeoItems, findGeoItem, saveGeoItem, claimGeoItem, releaseGeoItem, startNextGeoItem, geoClaimOf, geoProgressRows };
}
