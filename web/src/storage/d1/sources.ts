/**
 * 史料のスライス (`SourcesRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database } from '@cloudflare/workers-types';

import { deserializeMetadata } from '@/domain/metadata';
import type {
  Source,
  SourceListPage,
  SourceListQuery,
  SourceStage,
  SourcesRepo,
} from '../types';
import { MAX_FACETS } from '../types';
import { now, toSource, uid } from './shared';

/** 1 項目で数える値の数。人物のように値が多い項目で画面を埋めないため。 */
const MAX_FACET_VALUES = 300;

export function createSourcesRepo(db: D1Database): SourcesRepo {
  async function listSources(projectId: string): Promise<Source[]> {
    const { results } = await db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id) AS n_canvases,
                (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id AND c.status = 'approved') AS n_done,
                (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id AND c.status = 'needs_review') AS n_review
           FROM sources s WHERE s.project_id = ? ORDER BY s.sort_order, s.created_at`,
      )
      .bind(projectId)
      .all();
    return (results as any[]).map(toSource);
  }

  /**
   * 絞り込み・ページ送り付きの史料一覧。
   *
   * 史料 123 件を 1 画面に全部並べると、目当ての史料を探すにはスクロールしかなかった
   * (docs/TODO.md K)。段階は SQL の中で決める — 画面で全件を引いてから選ぶと、
   * ページ送りの意味がなくなる。
   *
   * 書誌メタデータの項目での絞り込みは、`sources.metadata` の JSON を json_each で読む。
   * 絞り込み用の表を別に持たないので、取り込みで書き込み行数が増えない (migrations/0014)。
   */
  async function listSourcesPage(projectId: string, opts: SourceListQuery): Promise<SourceListPage> {
    const q = (opts.q ?? '').trim();
    // LIKE の % と _ は字として探す（史料名に「_」が入っていても全件に化けないように）
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const cte = `WITH st AS (
        SELECT s.*,
               (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id) AS n_canvases,
               (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id AND c.status = 'approved') AS n_done,
               (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id AND c.status = 'needs_review') AS n_review,
               (SELECT COUNT(*) FROM canvases c WHERE c.source_id = s.id AND c.status <> 'untouched') AS n_touched
          FROM sources s
         WHERE s.project_id = ? AND (? = '' OR s.title LIKE ? ESCAPE '\\')
      ), staged AS (
        SELECT st.*,
               CASE WHEN n_canvases > 0 AND n_done = n_canvases THEN 'done'
                    WHEN n_review > 0 THEN 'needs_review'
                    WHEN n_touched > 0 THEN 'in_progress'
                    ELSE 'untouched' END AS stage
          FROM st
      )`;
    const cteBinds = [projectId, q, like];
    const stage = opts.stage ?? null;
    const filters = (opts.filters ?? []).slice(0, MAX_FACETS);
    const facets = [...new Set(opts.facets ?? [])].slice(0, MAX_FACETS);

    /** 段階と項目の絞り込み。`except` で自分自身の軸だけ外す（件数を数えるため）。 */
    const where = (except: { stage?: boolean; label?: string }) => {
      const parts: string[] = ['1 = 1'];
      const binds: unknown[] = [];
      if (stage && !except.stage) {
        parts.push('stage = ?');
        binds.push(stage);
      }
      for (const f of filters) {
        if (f.label === except.label) continue;
        parts.push(
          `EXISTS (SELECT 1 FROM json_each(staged.metadata, '$.metadata') m
                    WHERE json_extract(m.value, '$.label') = ? AND json_extract(m.value, '$.value') = ?)`,
        );
        binds.push(f.label, f.value);
      }
      return { sql: parts.join(' AND '), binds };
    };

    const all = where({});
    const noStage = where({ stage: true });
    const results = await db.batch([
      db
        .prepare(
          `${cte} SELECT *, COUNT(*) OVER () AS n_total FROM staged WHERE ${all.sql}
            ORDER BY sort_order, created_at LIMIT ? OFFSET ?`,
        )
        .bind(...cteBinds, ...all.binds, opts.limit, Math.max(0, opts.offset)),
      db
        .prepare(`${cte} SELECT stage, COUNT(*) AS n FROM staged WHERE ${noStage.sql} GROUP BY stage`)
        .bind(...cteBinds, ...noStage.binds),
      ...facets.map((label) => {
        const w = where({ label });
        return db
          .prepare(
            `${cte} SELECT json_extract(m.value, '$.value') AS value, COUNT(DISTINCT staged.id) AS n
               FROM staged, json_each(staged.metadata, '$.metadata') m
              WHERE json_extract(m.value, '$.label') = ? AND ${w.sql}
              GROUP BY value ORDER BY n DESC, value LIMIT ${MAX_FACET_VALUES}`,
          )
          .bind(...cteBinds, label, ...w.binds);
      }),
    ]);
    const [page, grouped, ...facetRows] = results;

    const counts: Record<SourceStage, number> = { untouched: 0, in_progress: 0, needs_review: 0, done: 0 };
    for (const r of grouped.results as { stage: SourceStage; n: number }[]) counts[r.stage] = r.n;
    const rows = page.results as any[];
    // 範囲外のページでは行が無く COUNT(*) OVER () も取れないので、段階ごとの数から出す
    const total = stage ? counts[stage] : Object.values(counts).reduce((a, b) => a + b, 0);

    const wanted = new Set(facets);
    const facetValues: SourceListPage['facetValues'] = {};
    for (const r of rows) {
      const seen = new Set<string>();
      facetValues[r.id] = deserializeMetadata(r.metadata).metadata.filter((e) => {
        const k = `${e.label}\u0000${e.value}`;
        if (!wanted.has(e.label) || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }

    return {
      sources: rows.map(toSource),
      total: rows[0]?.n_total ?? total,
      counts,
      facets: facets.map((label, i) => ({
        label,
        values: facetRows[i].results as { value: string; n: number }[],
      })),
      facetValues,
    };
  }

  async function listSourceMetadataLabels(projectId: string): Promise<{ label: string; n: number }[]> {
    const { results } = await db
      .prepare(
        `SELECT json_extract(m.value, '$.label') AS label, COUNT(DISTINCT s.id) AS n
           FROM sources s, json_each(s.metadata, '$.metadata') m
          WHERE s.project_id = ?
          GROUP BY label ORDER BY n DESC, label`,
      )
      .bind(projectId)
      .all();
    return results as { label: string; n: number }[];
  }

  /** 画像（コマ）の資料情報に現れる項目名。項目定義の「今ある項目から作る」の候補 (migrations/0018)。 */
  async function listCanvasMetadataLabels(projectId: string): Promise<{ label: string; n: number }[]> {
    const { results } = await db
      .prepare(
        // 別名を `label` にしない。canvases には `label` 列（コマの名前）があり、
        // GROUP BY label がそちらに解決されて、項目名ではなくコマ名で集計されてしまう。
        `SELECT json_extract(m.value, '$.label') AS field, COUNT(DISTINCT c.id) AS n
           FROM canvases c, json_each(c.metadata, '$.metadata') m
          WHERE c.project_id = ?
          GROUP BY field ORDER BY n DESC, field`,
      )
      .bind(projectId)
      .all();
    return (results as { field: string; n: number }[]).map((r) => ({ label: r.field, n: r.n }));
  }

  async function findSource(id: string): Promise<Source | null> {
    const r = await db.prepare('SELECT * FROM sources WHERE id = ?').bind(id).first();
    return r ? toSource(r) : null;
  }

  async function createSource(input: {
    projectId: string;
    title: string;
    sourceUrl?: string | null;
    sourceType?: Source['sourceType'];
    importedFrom?: string | null;
  }): Promise<Source> {
    const id = uid();
    const t = now();
    await db
      .prepare(
        `INSERT INTO sources (id, project_id, title, source_url, source_type, attribution, imported_from, sort_order, created_at, updated_at)
         VALUES (?,?,?,?,?,'',?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM sources WHERE project_id = ?), ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        input.title,
        input.sourceUrl ?? null,
        input.sourceType ?? 'urls',
        input.importedFrom ?? null,
        input.projectId,
        t,
        t,
      )
      .run();
    return (await findSource(id))!;
  }

  async function ensureSourcesByUrl(projectId: string, items: { url: string; title: string }[]): Promise<Source[]> {
    const { results } = await db
      .prepare('SELECT source_url FROM sources WHERE project_id = ? AND source_url IS NOT NULL')
      .bind(projectId)
      .all();
    const have = new Set((results as { source_url: string }[]).map((r) => r.source_url));
    const missing: { url: string; title: string }[] = [];
    for (const it of items) {
      if (have.has(it.url)) continue;
      have.add(it.url);
      missing.push(it);
    }
    // One INSERT per source; the NOT EXISTS keeps a concurrent twin call from adding the same URL twice.
    // sort_order continues after the current maximum (computed once, then counted up).
    const { results: mx } = await db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM sources WHERE project_id = ?')
      .bind(projectId)
      .all();
    let order = Number((mx as { m: number }[])[0]?.m ?? -1) + 1;
    const t = now();
    for (let i = 0; i < missing.length; i += 50) {
      await db.batch(
        missing.slice(i, i + 50).map((m) =>
          db
            .prepare(
              `INSERT INTO sources (id, project_id, title, source_url, source_type, attribution, imported_from, sort_order, created_at, updated_at)
               SELECT ?, ?, ?, ?, 'iiif', '', NULL, ?, ?, ?
                WHERE NOT EXISTS (SELECT 1 FROM sources WHERE project_id = ? AND source_url = ?)`,
            )
            .bind(uid(), projectId, m.title, m.url, order++, t, t, projectId, m.url),
        ),
      );
    }
    const byUrl = new Map<string, Source>();
    for (const s of await listSources(projectId)) if (s.sourceUrl && !byUrl.has(s.sourceUrl)) byUrl.set(s.sourceUrl, s);
    return items.map((it) => byUrl.get(it.url)!).filter(Boolean);
  }

  async function ensureSource(projectId: string, title: string, importedFrom: string | null): Promise<Source> {
    const r = await db
      .prepare('SELECT * FROM sources WHERE project_id = ? AND title = ? LIMIT 1')
      .bind(projectId, title)
      .first();
    if (r) return toSource(r);
    return createSource({ projectId, title, sourceType: 'import', importedFrom });
  }

  async function deleteSource(id: string): Promise<void> {
    await db.batch([
      db
        .prepare('DELETE FROM chars WHERE canvas_id IN (SELECT id FROM canvases WHERE source_id = ?)')
        .bind(id),
      db
        .prepare('DELETE FROM kaos WHERE canvas_id IN (SELECT id FROM canvases WHERE source_id = ?)')
        .bind(id),
      db
        .prepare('DELETE FROM notes WHERE canvas_id IN (SELECT id FROM canvases WHERE source_id = ?)')
        .bind(id),
      db
        .prepare('DELETE FROM canvas_views WHERE canvas_id IN (SELECT id FROM canvases WHERE source_id = ?)')
        .bind(id),
      db
        .prepare('DELETE FROM koui_tally WHERE canvas_id IN (SELECT id FROM canvases WHERE source_id = ?)')
        .bind(id),
      db.prepare('DELETE FROM canvases WHERE source_id = ?').bind(id),
      db.prepare('DELETE FROM sources WHERE id = ?').bind(id),
    ]);
  }

  async function sortSourcesByTitle(projectId: string): Promise<number> {
    const { results } = await db
      .prepare('SELECT id, title, sort_order FROM sources WHERE project_id = ? ORDER BY sort_order, created_at')
      .bind(projectId)
      .all();
    // 数字は数として比べる（「2 須磨」が「10 賢木」より前、「01」と「1」も同じ並び）
    const cmp = new Intl.Collator('ja', { numeric: true }).compare;
    const sorted = [...(results as any[])].sort((a, b) => cmp(a.title, b.title));
    // 並びが変わる史料だけ書く（書き込みの行数を増やさない）
    const moves = sorted.filter((r, i) => r.sort_order !== i).map((r) => ({ id: r.id, i: sorted.indexOf(r) }));
    if (moves.length === 0) return 0;
    const t = now();
    await db.batch(
      moves.map((m) =>
        db.prepare('UPDATE sources SET sort_order = ?, updated_at = ? WHERE id = ?').bind(m.i, t, m.id),
      ),
    );
    return moves.length;
  }

  return {
    listSources,
    listSourcesPage,
    listSourceMetadataLabels,
    listCanvasMetadataLabels,
    findSource,
    createSource,
    ensureSource,
    ensureSourcesByUrl,
    deleteSource,
    sortSourcesByTitle,
  };
}
