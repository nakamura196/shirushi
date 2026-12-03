/**
 * 書誌メタデータのスライス (`MetadataRepo` の D1 実装)。
 *
 * 史料・コマの行に 1 列 (`metadata`) を足しただけだが、読み書きは sources.ts /
 * canvases.ts に混ぜずここに置く (docs/PARALLEL_WORK.md)。
 *
 * **D1 の書き込み行数を守る。** 取り込みは同じファイルを何度も流す運用になるので、
 * 値が変わらない行は `metadata IS NOT ?` で UPDATE の対象から外す。対象外の行は
 * 書き込み行数に数えられない。
 */

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import type { MetadataKey, MetadataRepo, MetadataTarget, SourceExportInfo } from '../types';

/** バインド変数は 1 クエリ 100 個まで。project_id の 1 個を残して詰める。 */
const IN_CHUNK = 90;
/** db.batch 1 回あたりの文の数。 */
const BATCH = 50;

type Column = 'id' | 'iiif_canvas_id' | 'image_url' | 'title';

export function createMetadataRepo(db: D1Database): MetadataRepo {
  async function getSourceMetadata(sourceId: string): Promise<string | null> {
    const r = await db
      .prepare('SELECT metadata FROM sources WHERE id = ?')
      .bind(sourceId)
      .first<{ metadata: string | null }>();
    return r?.metadata ?? null;
  }

  async function getCanvasMetadata(canvasId: string): Promise<string | null> {
    const r = await db
      .prepare('SELECT metadata FROM canvases WHERE id = ?')
      .bind(canvasId)
      .first<{ metadata: string | null }>();
    return r?.metadata ?? null;
  }

  async function getCanvasMetadataMany(canvasIds: string[]): Promise<Map<string, string | null>> {
    if (canvasIds.length === 0) return new Map();
    const { results } = await db
      .prepare('SELECT id, metadata FROM canvases WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(canvasIds))
      .all<{ id: string; metadata: string | null }>();
    return new Map(results.map((r) => [r.id, r.metadata]));
  }

  async function listSourcesForExport(sourceIds: string[]): Promise<SourceExportInfo[]> {
    if (sourceIds.length === 0) return [];
    const { results } = await db
      .prepare(
        `SELECT id, title, sort_order, metadata FROM sources
          WHERE id IN (SELECT value FROM json_each(?)) ORDER BY sort_order, created_at`,
      )
      .bind(JSON.stringify(sourceIds))
      .all<{ id: string; title: string; sort_order: number; metadata: string | null }>();
    return results.map((r) => ({ id: r.id, title: r.title, sortOrder: r.sort_order, metadata: r.metadata }));
  }

  /** 1 つの列について、値 → 行 をまとめて引く。同じ値が複数行にあれば並び順で先のもの。 */
  async function lookup(
    table: 'sources' | 'canvases',
    column: Column,
    projectId: string,
    values: string[],
  ): Promise<Map<string, { id: string; metadata: string | null }>> {
    const out = new Map<string, { id: string; metadata: string | null }>();
    const unique = [...new Set(values)];
    for (let i = 0; i < unique.length; i += IN_CHUNK) {
      const chunk = unique.slice(i, i + IN_CHUNK);
      const { results } = await db
        .prepare(
          `SELECT id, metadata, ${column} AS k FROM ${table}
            WHERE project_id = ? AND ${column} IN (${chunk.map(() => '?').join(',')})
            ORDER BY sort_order, id`,
        )
        .bind(projectId, ...chunk)
        .all<{ id: string; metadata: string | null; k: string }>();
      for (const r of results) {
        if (!out.has(r.k)) out.set(r.k, { id: r.id, metadata: r.metadata });
      }
    }
    return out;
  }

  async function resolveMetadataTargets(
    projectId: string,
    keys: MetadataKey[],
  ): Promise<(MetadataTarget | null)[]> {
    const specs: { table: 'sources' | 'canvases'; column: Column; field: string }[] = [
      { table: 'sources', column: 'id', field: 'sourceId' },
      { table: 'sources', column: 'title', field: 'sourceTitle' },
      { table: 'canvases', column: 'id', field: 'canvasId' },
      { table: 'canvases', column: 'iiif_canvas_id', field: 'iiifCanvasId' },
      { table: 'canvases', column: 'image_url', field: 'imageUrl' },
    ];

    const found = new Map<string, Map<string, { id: string; metadata: string | null }>>();
    for (const spec of specs) {
      const values = keys
        .map((k) => (k as Record<string, string>)[spec.field])
        .filter((v): v is string => typeof v === 'string');
      if (values.length) found.set(spec.field, await lookup(spec.table, spec.column, projectId, values));
    }

    return keys.map((k) => {
      for (const spec of specs) {
        const v = (k as Record<string, string>)[spec.field];
        if (typeof v !== 'string') continue;
        const hit = found.get(spec.field)?.get(v);
        return hit
          ? { kind: spec.table === 'sources' ? 'source' : 'canvas', id: hit.id, current: hit.metadata }
          : null;
      }
      return null;
    });
  }

  async function writeMetadata(
    writes: { kind: 'source' | 'canvas'; id: string; metadata: string | null }[],
  ): Promise<number> {
    // 同じ行への書き込みが重なったら後勝ち。1 行を 2 回書くと行数を 2 回数えられる。
    const last = new Map<string, (typeof writes)[number]>();
    for (const w of writes) last.set(`${w.kind}:${w.id}`, w);

    // 資料情報は書き出しの行（項目・史料の列）に入るので、変わったらコマの updated_at も上げる。
    // 上げないと、差分の取り込み（export-profiles/…/pages の filter[updatedSince]）に出てこない。
    // 史料の資料情報なら、その史料のコマ全部を上げる。値が変わらない書き込みでは上げない。
    // revision は上げない（revision は注記の編集の衝突を見るためのもの）。
    const t = new Date().toISOString();
    const groups: { stmts: D1PreparedStatement[]; counted: number }[] = [...last.values()].map((w) =>
      w.kind === 'canvas'
        ? {
            stmts: [
              db
                .prepare('UPDATE canvases SET metadata = ?, updated_at = ? WHERE id = ? AND metadata IS NOT ?')
                .bind(w.metadata, t, w.id, w.metadata),
            ],
            counted: 0,
          }
        : {
            // コマを先に上げる（史料の行を書き換えた後では「変わったか」が判定できない）。
            stmts: [
              db
                .prepare(
                  `UPDATE canvases SET updated_at = ?
                    WHERE source_id = ?
                      AND EXISTS (SELECT 1 FROM sources WHERE id = ? AND metadata IS NOT ?)`,
                )
                .bind(t, w.id, w.id, w.metadata),
              db.prepare('UPDATE sources SET metadata = ? WHERE id = ? AND metadata IS NOT ?').bind(w.metadata, w.id, w.metadata),
            ],
            counted: 1,
          },
    );

    // 戻り値は「書き換えた資料情報の件数」のまま（コマの updated_at の分は数えない）。
    const flat: { stmt: D1PreparedStatement; count: boolean }[] = groups.flatMap((g) =>
      g.stmts.map((stmt, i) => ({ stmt, count: i === g.counted })),
    );
    let changed = 0;
    for (let i = 0; i < flat.length; i += BATCH) {
      const slice = flat.slice(i, i + BATCH);
      const results = await db.batch(slice.map((s) => s.stmt));
      results.forEach((r, j) => {
        if (slice[j].count) changed += (r.meta as { changes?: number })?.changes ?? 0;
      });
    }
    return changed;
  }

  return { getSourceMetadata, getCanvasMetadata, getCanvasMetadataMany, listSourcesForExport, resolveMetadataTargets, writeMetadata };
}
