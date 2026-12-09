/**
 * コマのスライス (`CanvasesRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type {
  Canvas,
  CanvasChange,
  CanvasInput,
  CanvasStatus,
  CanvasesRepo,
  CheckCounts,
  CheckCountsReport,
  NeighborCanvas,
} from '../types';
import { int, now, optInt, toCanvas } from './shared';

export function createCanvasesRepo(db: D1Database): CanvasesRepo {
  /**
   * プロジェクト内の全史料について、**先頭 N 枚だけ**をまとめて引く。
   *
   * プロジェクト画面は史料ごとにコマの札を並べるが、素直に書くと
   * **史料の数だけ問い合わせが飛ぶ**（実データで 123 回）。しかも全コマ（393 枚）を
   * 読んで、そのぶんのサムネイルを 1 枚の画面に並べることになる。
   *
   * ここは window 関数で 1 本にまとめ、**返る行数を史料数 × N に固定する**。
   * 全部見たい時は史料の画面へ送る（そちらはページ送り付き）。
   */
  async function listCanvasPreviews(
    projectId: string,
    perSource: number,
    sourceIds?: string[],
  ): Promise<Canvas[]> {
    if (sourceIds && sourceIds.length === 0) return [];
    const ids = sourceIds ? JSON.stringify(sourceIds) : null;
    const { results } = await db
      .prepare(
        `SELECT * FROM (
           SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.source_id ORDER BY c.sort_order, c.label) AS rn
             FROM canvases c WHERE c.project_id = ?
              AND (? IS NULL OR c.source_id IN (SELECT value FROM json_each(?)))
         ) WHERE rn <= ?
         ORDER BY source_id, sort_order, label`,
      )
      .bind(projectId, ids, ids, perSource)
      .all();
    return (results as any[]).map(toCanvas);
  }

  /**
   * 承認済みでない最初のコマ。並びは史料の画面・プロジェクトの画面と同じ (史料の sort_order → コマの sort_order)。
   * プロジェクト全体なら idx_canvases_project、史料の中なら idx_canvases_source で行を絞ってから 1 件で止める。
   */
  async function firstUnapprovedCanvas(projectId: string, sourceId: string | null = null): Promise<string | null> {
    const r = await db
      .prepare(
        `SELECT c.id FROM canvases c JOIN sources s ON s.id = c.source_id
          WHERE c.project_id = ?1 AND (?2 IS NULL OR c.source_id = ?2) AND c.status <> 'approved'
          ORDER BY s.sort_order, s.title, c.sort_order, c.label LIMIT 1`,
      )
      .bind(projectId, sourceId)
      .first<{ id: string }>();
    return r?.id ?? null;
  }

  /**
   * 史料 1 つのコマをページ送りで引く。**総数も一緒に返す**（「3 / 12 ページ」を出すため）。
   *
   * ここは件数が読めない（1 史料に何枚入るかは史料次第）ので、
   * 画面から全部引かせない。カーソルではなく offset にしてあるのは、
   * 史料の中は並びが固定（`sort_order, label`）で、ページ番号で飛べる方が校訂に向くため。
   */
  async function listCanvasesPage(
    sourceId: string,
    offset: number,
    limit: number,
  ): Promise<{ canvases: Canvas[]; total: number }> {
    const [page, count] = await Promise.all([
      db
        .prepare(
          'SELECT * FROM canvases WHERE source_id = ? ORDER BY sort_order, label LIMIT ? OFFSET ?',
        )
        .bind(sourceId, limit, Math.max(0, offset))
        .all(),
      db
        .prepare('SELECT COUNT(*) AS n FROM canvases WHERE source_id = ?')
        .bind(sourceId)
        .first<{ n: number }>(),
    ]);
    return { canvases: (page.results as any[]).map(toCanvas), total: count?.n ?? 0 };
  }

  /**
   * 同じ史料の**前後のコマ**（id とラベルだけ）。
   *
   * エディタで 1 枚直したら次へ進みたい。一覧へ戻って選び直すのは、
   * **300 枚あるとそれだけで作業にならない**。
   *
   * 並びは一覧と同じ `sort_order, label`。**全件を読まない** — 前後 1 枚ずつを
   * SQL で決めるので、史料が何枚あっても 2 行しか返らない。
   */
  async function neighborCanvases(
    canvasId: string,
  ): Promise<{ prev: NeighborCanvas | null; next: NeighborCanvas | null }> {
    const cur = await db
      .prepare('SELECT source_id, sort_order, label FROM canvases WHERE id = ?')
      .bind(canvasId)
      .first<{ source_id: string; sort_order: number; label: string }>();
    if (!cur) return { prev: null, next: null };

    // (sort_order, label) の辞書順で 1 つ前 / 1 つ後。同順位はラベルで決着する。
    // 画像の URL と大きさも返す。校異の確認画面が「続きの頁を見る」で次の頁の紙面を出すため (1 行のまま)
    const cols = 'id, label, image_url AS imageUrl, width, height';
    const [prev, next] = await Promise.all([
      db
        .prepare(
          `SELECT ${cols} FROM canvases
            WHERE source_id = ? AND (sort_order < ? OR (sort_order = ? AND label < ?))
            ORDER BY sort_order DESC, label DESC LIMIT 1`,
        )
        .bind(cur.source_id, cur.sort_order, cur.sort_order, cur.label)
        .first<NeighborCanvas>(),
      db
        .prepare(
          `SELECT ${cols} FROM canvases
            WHERE source_id = ? AND (sort_order > ? OR (sort_order = ? AND label > ?))
            ORDER BY sort_order, label LIMIT 1`,
        )
        .bind(cur.source_id, cur.sort_order, cur.sort_order, cur.label)
        .first<NeighborCanvas>(),
    ]);
    return { prev: prev ?? null, next: next ?? null };
  }

  /**
   * 同じ史料で、**まだ人が見ていない枠** (auto / imported) が残る次のコマ。
   *
   * 写真の枠を見終えたら、次に見るべき写真へ一手で移りたい (2026-09-28)。隣のコマへ
   * 進むだけだと、見終えた写真を何枚も開いては閉じることになる。並びは一覧と同じ
   * `sort_order, label` で、今のコマより後ろを先に探し、無ければ先頭から今のコマの手前まで。
   * `LIMIT 1` で最初の 1 枚だけ引くので、順に作業していれば数行しか読まない。
   */
  /**
   * 次の史料の最初のコマ。史料の並びは一覧と同じ `sort_order, created_at`、コマの並びは `sort_order, label`。
   * 校異源氏物語は頁番号が帖をまたいで続くので、帖の最後の頁の【續…頁】は次の帖の最初の頁を指す。
   */
  async function firstCanvasOfNextSource(canvasId: string): Promise<NeighborCanvas | null> {
    const row = await db
      .prepare(
        `SELECT c.id, c.label, c.image_url AS imageUrl, c.width, c.height FROM canvases c
          WHERE c.source_id = (
            SELECT s.id FROM canvases me
              JOIN sources cur ON cur.id = me.source_id
              JOIN sources s ON s.project_id = cur.project_id
             WHERE me.id = ?
               AND (s.sort_order > cur.sort_order
                    OR (s.sort_order = cur.sort_order AND s.created_at > cur.created_at))
             ORDER BY s.sort_order, s.created_at LIMIT 1)
          ORDER BY c.sort_order, c.label LIMIT 1`,
      )
      .bind(canvasId)
      .first<NeighborCanvas>();
    return row ?? null;
  }

  async function nextCanvasToCheck(canvasId: string): Promise<{ id: string; label: string } | null> {
    const cur = await db
      .prepare('SELECT source_id, sort_order, label FROM canvases WHERE id = ?')
      .bind(canvasId)
      .first<{ source_id: string; sort_order: number; label: string }>();
    if (!cur) return null;
    const pending = `EXISTS (SELECT 1 FROM kaos k WHERE k.canvas_id = c.id AND k.provenance IN ('auto', 'imported'))`;
    const after = await db
      .prepare(
        `SELECT c.id, c.label FROM canvases c
          WHERE c.source_id = ? AND (c.sort_order > ? OR (c.sort_order = ? AND c.label > ?)) AND ${pending}
          ORDER BY c.sort_order, c.label LIMIT 1`,
      )
      .bind(cur.source_id, cur.sort_order, cur.sort_order, cur.label)
      .first<{ id: string; label: string }>();
    if (after) return after;
    const before = await db
      .prepare(
        `SELECT c.id, c.label FROM canvases c
          WHERE c.source_id = ? AND (c.sort_order < ? OR (c.sort_order = ? AND c.label < ?)) AND ${pending}
          ORDER BY c.sort_order, c.label LIMIT 1`,
      )
      .bind(cur.source_id, cur.sort_order, cur.sort_order, cur.label)
      .first<{ id: string; label: string }>();
    return before ?? null;
  }

  /**
   * まとめて段階を動かす（史料 1 つ、または プロジェクト全体）。
   *
   * **1 枚ずつ叩かせない。** 実運用で最初にやることが「機械が付けた 393 コマを
   * まとめて確認待ちにする」で、これを画面から 393 回押させるのは運用として続かない。
   *
   * `from` を指定すると**その段階のものだけ**動かす。全部を無条件に動かすと、
   * 既に人が承認したコマまで確認待ちへ引き戻してしまう（承認を消す事故は取り返しがつかない）。
   *
   * 承認印は `setCanvasStatus` と同じ規則で必ず落とす（`approved` 以外へ動かすため）。
   */
  async function bulkSetCanvasStatus(input: {
    projectId: string;
    sourceId?: string | null;
    to: CanvasStatus;
    from?: CanvasStatus | null;
    userId: string;
  }): Promise<number> {
    const where = ['project_id = ?'];
    const args: unknown[] = [input.projectId];
    if (input.sourceId) {
      where.push('source_id = ?');
      args.push(input.sourceId);
    }
    if (input.from) {
      where.push('status = ?');
      args.push(input.from);
    }
    // 動かす必要のない行を触らない（revision を無意味に進めないため）
    where.push('status <> ?');
    args.push(input.to);

    const t = now();
    const res = await db
      .prepare(
        `UPDATE canvases
            SET status = ?, reviewed_by = NULL, reviewed_at = NULL,
                revision = revision + 1, updated_at = ?, updated_by = ?
          WHERE ${where.join(' AND ')}`,
      )
      .bind(input.to, t, input.userId, ...args)
      .run();
    return (res.meta as any)?.changes ?? 0;
  }

  async function listCanvases(sourceId: string): Promise<Canvas[]> {
    const { results } = await db
      .prepare('SELECT * FROM canvases WHERE source_id = ? ORDER BY sort_order, label')
      .bind(sourceId)
      .all();
    return (results as any[]).map(toCanvas);
  }

  async function findCanvas(id: string): Promise<Canvas | null> {
    const r = await db.prepare('SELECT * FROM canvases WHERE id = ?').bind(id).first();
    return r ? toCanvas(r) : null;
  }

  /**
   * コマを登録する。id は画像 URL から決定的に導出されているので、
   * 同じ画像を二度登録しても既存行のメタを更新するだけで注記は壊れない。
   */
  /**
   * The canvas of a source that has this key (iiif_canvas_id if present, else image_url).
   * Idempotent registration looks canvases up by this, not by id (ids are random; migration 0035).
   * Uses the expression of idx_canvases_source_key so the lookup is an index hit.
   */
  async function findCanvasBySourceKey(sourceId: string, key: string): Promise<Canvas | null> {
    const row = await db
      .prepare('SELECT * FROM canvases WHERE source_id = ? AND COALESCE(iiif_canvas_id, image_url) = ?')
      .bind(sourceId, key)
      .first();
    return row ? toCanvas(row as any) : null;
  }

  async function upsertCanvas(
    projectId: string,
    input: CanvasInput,
    userId: string,
  ): Promise<{ created: boolean }> {
    const t = now();
    const existing = await db
      .prepare('SELECT project_id FROM canvases WHERE id = ?')
      .bind(input.id)
      .first<{ project_id: string }>();

    // Ids are random now, so this only fires if a caller passes the id of another project's
    // canvas. Refuse rather than silently move it (that used to hide a canvas from its project).
    if (existing && existing.project_id !== projectId) {
      throw new Error('canvas belongs to another project');
    }

    if (existing) {
      await db
        .prepare(
          `UPDATE canvases SET source_id = ?, label = ?, sort_order = ?, thumb_url = ?, thumb_data = ?,
                  iiif_canvas_id = ?, width = ?, height = ?,
                  iiif_width = COALESCE(?, iiif_width), iiif_height = COALESCE(?, iiif_height), sha256 = ?,
                  revision = revision + 1, updated_at = ?, updated_by = ?
             WHERE id = ?`,
        )
        .bind(
          input.sourceId,
          input.label,
          input.sortOrder,
          input.thumbUrl ?? null,
          input.thumbData ?? null,
          input.iiifCanvasId ?? null,
          int(input.width),
          int(input.height),
          optInt(input.iiifWidth),
          optInt(input.iiifHeight),
          input.sha256 ?? null,
          t,
          userId,
          input.id,
        )
        .run();
      return { created: false };
    }

    await db
      .prepare(
        `INSERT INTO canvases (id, project_id, source_id, label, sort_order, image_url, thumb_url, thumb_data,
                               iiif_canvas_id, width, height, iiif_width, iiif_height, sha256, status, n_chars, n_kaos,
                               revision, created_at, updated_at, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'untouched', 0, 0, 0, ?, ?, ?)`,
      )
      .bind(
        input.id,
        projectId,
        input.sourceId,
        input.label,
        input.sortOrder,
        input.imageUrl,
        input.thumbUrl ?? null,
        input.thumbData ?? null,
        input.iiifCanvasId ?? null,
        int(input.width),
        int(input.height),
        optInt(input.iiifWidth),
        optInt(input.iiifHeight),
        input.sha256 ?? null,
        t,
        t,
        userId,
      )
      .run();
    return { created: true };
  }

  async function deleteCanvas(id: string): Promise<void> {
    await db.batch([
      db.prepare('DELETE FROM chars WHERE canvas_id = ?').bind(id),
      db.prepare('DELETE FROM kaos WHERE canvas_id = ?').bind(id),
      db.prepare('DELETE FROM notes WHERE canvas_id = ?').bind(id),
      db.prepare('DELETE FROM canvas_snapshots WHERE canvas_id = ?').bind(id),
      db.prepare('DELETE FROM koui_tally WHERE canvas_id = ?').bind(id),
      db.prepare('DELETE FROM canvases WHERE id = ?').bind(id),
    ]);
  }

  /**
   * 承認を伴わない段階の付け替え (untouched / in_progress / needs_review)。
   *
   * **承認印は必ず落とす。** 承認済みのコマが編集で in_progress に戻った時に
   * reviewed_by が残っていると、「誰も見ていない状態に承認者名だけ残る」ことになり、
   * 書き出しの選別 (approved のものを正例にする) が信用できなくなる。
   * approved を立てるのは setCanvasReview だけ (storage/d1/review.ts)。
   */
  async function setCanvasStatus(id: string, status: CanvasStatus, userId: string): Promise<void> {
    await db
      .prepare(
        `UPDATE canvases
            SET status = ?, reviewed_by = NULL, reviewed_at = NULL,
                revision = revision + 1, updated_at = ?, updated_by = ?
          WHERE id = ?`,
      )
      .bind(status, now(), userId, id)
      .run();
  }

  async function canvasRevision(id: string): Promise<number> {
    const r = await db
      .prepare('SELECT revision FROM canvases WHERE id = ?')
      .bind(id)
      .first<{ revision: number }>();
    return r?.revision ?? 0;
  }

  async function listCanvasPage(projectId: string, afterId: string | null, limit: number): Promise<Canvas[]> {
    const { results } = afterId
      ? await db
          .prepare('SELECT * FROM canvases WHERE project_id = ? AND id > ? ORDER BY id LIMIT ?')
          .bind(projectId, afterId, limit)
          .all()
      : await db
          .prepare('SELECT * FROM canvases WHERE project_id = ? ORDER BY id LIMIT ?')
          .bind(projectId, limit)
          .all();
    return (results as any[]).map(toCanvas);
  }

  async function listCanvasChanges(
    projectId: string,
    since: string | null,
    after: { t: string; id: string } | null,
    limit: number,
  ): Promise<CanvasChange[]> {
    // 1 本目で (t, id, 削除か) だけを並べて limit 件に絞り、2 本目で生きているコマの本体を引く。
    // 本体ごと UNION すると列の形をそろえる必要があり、削除の側が崩れるため。
    // 条件は各枝の中に置く: 外側に置くと (project_id, updated_at, id) の索引が効かない。
    const cond = (t: string, idCol: string) =>
      `(?2 IS NULL OR ${t} >= ?2) AND (?3 IS NULL OR ${t} > ?3 OR (${t} = ?3 AND ${idCol} > ?4))`;
    const { results } = await db
      .prepare(
        `SELECT id, t, deleted FROM (
           SELECT id, updated_at AS t, 0 AS deleted FROM canvases
            WHERE project_id = ?1 AND ${cond('updated_at', 'id')}
           UNION ALL
           SELECT canvas_id AS id, deleted_at AS t, 1 AS deleted FROM canvas_tombstones
            WHERE project_id = ?1 AND ${cond('deleted_at', 'canvas_id')}
              AND NOT EXISTS (SELECT 1 FROM canvases c WHERE c.id = canvas_tombstones.canvas_id)
         ) ORDER BY t, id LIMIT ?5`,
      )
      .bind(projectId, since, after?.t ?? null, after?.id ?? null, limit)
      .all();
    const heads = results as { id: string; t: string; deleted: number }[];
    const liveIds = heads.filter((h) => !h.deleted).map((h) => h.id);
    const byId = new Map<string, Canvas>();
    if (liveIds.length > 0) {
      const { results: rows } = await db
        .prepare('SELECT * FROM canvases WHERE id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(liveIds))
        .all();
      for (const r of rows as any[]) byId.set(r.id, toCanvas(r));
    }
    const out: CanvasChange[] = [];
    for (const h of heads) {
      if (h.deleted) out.push({ t: h.t, id: h.id, deleted: true });
      else {
        const canvas = byId.get(h.id);
        // 2 本の間に消された場合。落とすとカーソルが先へ進んで削除を取りこぼすので、削除として返す
        out.push(canvas ? { t: h.t, id: h.id, deleted: false, canvas } : { t: h.t, id: h.id, deleted: true });
      }
    }
    return out;
  }

  async function countChecks(projectId: string): Promise<CheckCountsReport> {
    // 表ごとに (史料, 状態) で数えてから、ここで足し合わせる。書き込みは無い。
    const count = (table: 'kaos' | 'chars') =>
      db
        .prepare(
          `SELECT c.source_id AS sid, x.provenance AS p, COUNT(*) AS n
             FROM ${table} x JOIN canvases c ON c.id = x.canvas_id
            WHERE x.project_id = ?
            GROUP BY c.source_id, x.provenance`,
        )
        .bind(projectId)
        .all();
    const parts = await Promise.all([count('kaos'), count('chars')]);
    const empty = (): CheckCounts => ({ total: 0, fixed: 0, rejected: 0 });
    const bySource: Record<string, CheckCounts> = {};
    const project = empty();
    for (const { results } of parts) {
      for (const r of results as { sid: string; p: string; n: number }[]) {
        const s = (bySource[r.sid] ??= empty());
        for (const c of [s, project]) {
          c.total += r.n;
          if (r.p === 'fixed') c.fixed += r.n;
          else if (r.p === 'rejected') c.rejected += r.n;
        }
      }
    }
    return { bySource, project };
  }

  return {
    listCanvases,
    listCanvasesPage,
    neighborCanvases,
    nextCanvasToCheck,
    firstCanvasOfNextSource,
    listCanvasPreviews,
    firstUnapprovedCanvas,
    countChecks,
    findCanvas,
    findCanvasBySourceKey,
    upsertCanvas,
    deleteCanvas,
    setCanvasStatus,
    bulkSetCanvasStatus,
    canvasRevision,
    listCanvasPage,
    listCanvasChanges,
  };
}
