/**
 * 自由注記 (notes, migration 0032) のスライス (`NotesRepo` の D1 実装)。
 *
 * anno から取り込む注記の受け皿。字 (chars) でも花押 (kaos) でもないので、コマの注記数や
 * 状態 (untouched / in_progress ...) には触れない。座標は画像のピクセル。
 * 一括 INSERT は annotations.ts と同じく JSON 1 個を json_each() で展開する (D1 の 100 変数制限のため)。
 */

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import {
  normalizeNoteGeometry,
  serializeNoteMetadata,
  serializeNoteTags,
  type NoteGeometry,
  type NoteInput,
} from '@/domain/notes';
import type { LegacyNoteRow, NoteAnnotation, NoteUpdate, NotesRepo } from '../types';
import { INSERT_CHUNK, chunk, now, toNote, uid } from './shared';

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function groupByCanvas(rows: any[]): Map<string, NoteAnnotation[]> {
  const out = new Map<string, NoteAnnotation[]>();
  for (const row of rows) {
    const list = out.get(row.canvas_id);
    if (list) list.push(toNote(row));
    else out.set(row.canvas_id, [toNote(row)]);
  }
  return out;
}

export function createNotesRepo(db: D1Database): NotesRepo {
  async function listNotes(canvasId: string): Promise<NoteAnnotation[]> {
    const { results } = await db
      .prepare('SELECT * FROM notes WHERE canvas_id = ? ORDER BY y1, x1, id')
      .bind(canvasId)
      .all();
    return (results as any[]).map(toNote);
  }

  async function listNotesByCanvases(canvasIds: string[]): Promise<Map<string, NoteAnnotation[]>> {
    if (canvasIds.length === 0) return new Map();
    const { results } = await db
      .prepare('SELECT * FROM notes WHERE canvas_id IN (SELECT value FROM json_each(?)) ORDER BY canvas_id, y1, x1, id')
      .bind(JSON.stringify(canvasIds))
      .all();
    return groupByCanvas(results as any[]);
  }

  async function listNotesForLegacyApi(
    userId: string,
    opts: { manifestUrls?: string[] | null; iiifCanvasId?: string | null },
  ): Promise<LegacyNoteRow[]> {
    const where: string[] = [];
    const binds: unknown[] = [userId];
    if (opts.manifestUrls) {
      if (opts.manifestUrls.length === 0) return [];
      where.push('s.source_url IN (SELECT value FROM json_each(?))');
      binds.push(JSON.stringify(opts.manifestUrls));
    }
    if (opts.iiifCanvasId) {
      where.push('c.iiif_canvas_id = ?');
      binds.push(opts.iiifCanvasId);
    } else {
      where.push('c.iiif_canvas_id IS NOT NULL');
    }
    const { results } = await db
      .prepare(
        `SELECT n.*, s.source_url AS manifest_url, c.iiif_canvas_id AS iiif_canvas_id,
                c.width AS c_width, c.height AS c_height, c.iiif_width AS c_iiif_width, c.iiif_height AS c_iiif_height
           FROM notes n
           JOIN project_members m ON m.project_id = n.project_id AND m.user_id = ? AND m.role = 'owner'
           JOIN canvases c ON c.id = n.canvas_id
           JOIN sources s ON s.id = c.source_id
          WHERE s.source_url IS NOT NULL AND ${where.join(' AND ')}
          ORDER BY s.source_url, c.iiif_canvas_id, n.y1, n.x1, n.id`,
      )
      .bind(...binds)
      .all();
    return (results as any[]).map((r) => ({
      note: toNote(r),
      manifestUrl: r.manifest_url,
      iiifCanvasId: r.iiif_canvas_id,
      width: r.c_width,
      height: r.c_height,
      iiifWidth: r.c_iiif_width ?? null,
      iiifHeight: r.c_iiif_height ?? null,
    }));
  }

  async function findNote(id: string): Promise<NoteAnnotation | null> {
    const r = await db.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first();
    return r ? toNote(r) : null;
  }

  function noteInserts(
    canvasId: string,
    projectId: string,
    inputs: NoteInput[],
    userId: string,
    t: string,
    importBatch: string | null,
  ): { stmts: D1PreparedStatement[]; ids: string[] } {
    const ids: string[] = [];
    // 先に全部検めて、1 件でも不正なら何も書かない。
    const geoms: NoteGeometry[] = inputs.map((n) => normalizeNoteGeometry(n));
    const stmts = chunk(inputs.map((n, i) => ({ n, g: geoms[i] })), INSERT_CHUNK).map((group) => {
      const rows = group.map(({ n, g }) => {
        const id = uid();
        ids.push(id);
        return {
          id,
          sh: g.shape,
          pt: g.points ? JSON.stringify(g.points) : null,
          x1: g.x1,
          y1: g.y1,
          x2: g.x2,
          y2: g.y2,
          bd: n.body ?? '',
          bf: n.bodyFormat ?? 'plain',
          md: serializeNoteMetadata(n.metadata),
          tg: serializeNoteTags(n.tags),
          p: n.provenance ?? 'fixed',
          sr: n.sourceRef ?? null,
          cb: n.createdBy === undefined ? userId : n.createdBy,
          ca: n.createdAt ?? t,
          ub: n.updatedBy === undefined ? userId : n.updatedBy,
          ua: n.updatedAt ?? n.createdAt ?? t,
        };
      });
      return db
        .prepare(
          `INSERT INTO notes (id, canvas_id, project_id, shape, points, x1, y1, x2, y2, body, body_format,
                              metadata, tags, provenance, source_ref, import_batch,
                              created_by, created_at, updated_by, updated_at)
           SELECT json_extract(value, '$.id'), ?2, ?3,
                  json_extract(value, '$.sh'), json_extract(value, '$.pt'),
                  json_extract(value, '$.x1'), json_extract(value, '$.y1'),
                  json_extract(value, '$.x2'), json_extract(value, '$.y2'),
                  json_extract(value, '$.bd'), json_extract(value, '$.bf'),
                  json_extract(value, '$.md'), json_extract(value, '$.tg'),
                  json_extract(value, '$.p'),  json_extract(value, '$.sr'), ?4,
                  json_extract(value, '$.cb'), json_extract(value, '$.ca'),
                  json_extract(value, '$.ub'), json_extract(value, '$.ua')
             FROM json_each(?1)`,
        )
        .bind(JSON.stringify(rows), canvasId, projectId, importBatch);
    });
    return { stmts, ids };
  }

  async function createNote(
    canvasId: string,
    projectId: string,
    input: NoteInput,
    userId: string,
  ): Promise<NoteAnnotation> {
    const { stmts, ids } = noteInserts(canvasId, projectId, [input], userId, now(), null);
    await db.batch(stmts);
    return (await findNote(ids[0]))!;
  }

  async function updateNote(
    id: string,
    patch: NoteUpdate,
    userId: string,
  ): Promise<{ before: NoteAnnotation; after: NoteAnnotation } | null> {
    const before = await findNote(id);
    if (!before) return null;

    const sets: string[] = [];
    const binds: unknown[] = [];
    const set = (col: string, v: unknown) => {
      sets.push(`${col} = ?`);
      binds.push(v);
    };

    if (patch.shape !== undefined || patch.points !== undefined || patch.b !== undefined) {
      const g = normalizeNoteGeometry({
        shape: patch.shape ?? before.shape,
        points: patch.points ?? before.points ?? undefined,
        b: patch.b ?? before.b,
      });
      const bb = [g.x1, g.y1, g.x2, g.y2];
      if (g.shape !== before.shape) set('shape', g.shape);
      if (!sameJson(g.points, before.points)) set('points', g.points ? JSON.stringify(g.points) : null);
      if (!sameJson(bb, before.b)) {
        set('x1', g.x1);
        set('y1', g.y1);
        set('x2', g.x2);
        set('y2', g.y2);
      }
    }
    if (patch.body !== undefined && patch.body !== before.body) set('body', patch.body);
    if (patch.bodyFormat !== undefined && patch.bodyFormat !== before.bodyFormat) set('body_format', patch.bodyFormat);
    if (patch.metadata !== undefined && !sameJson(patch.metadata, before.metadata)) {
      set('metadata', serializeNoteMetadata(patch.metadata));
    }
    if (patch.tags !== undefined && !sameJson(patch.tags, before.tags)) set('tags', serializeNoteTags(patch.tags));
    if (patch.provenance !== undefined && patch.provenance !== before.provenance) set('provenance', patch.provenance);

    // 何も変わらなければ書かない (更新者・更新時刻も動かさない)。
    if (sets.length === 0) return { before, after: before };

    set('updated_by', userId);
    set('updated_at', now());
    await db
      .prepare(`UPDATE notes SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...binds, id)
      .run();
    return { before, after: (await findNote(id))! };
  }

  async function deleteNote(id: string): Promise<boolean> {
    const r = await db.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
    return (r.meta?.changes ?? 0) > 0;
  }

  async function bulkInsertNotes(
    canvasId: string,
    projectId: string,
    inputs: NoteInput[],
    userId: string,
    opts?: { importBatch?: string },
  ): Promise<number> {
    if (inputs.length === 0) return 0;
    const { stmts } = noteInserts(canvasId, projectId, inputs, userId, now(), opts?.importBatch ?? null);
    await db.batch(stmts);
    return inputs.length;
  }

  async function deleteNotesByImportBatch(batch: string): Promise<number> {
    const r = await db.prepare('DELETE FROM notes WHERE import_batch = ?').bind(batch).run();
    return r.meta?.changes ?? 0;
  }

  return {
    listNotes,
    listNotesForLegacyApi,
    listNotesByCanvases,
    findNote,
    createNote,
    updateNote,
    deleteNote,
    bulkInsertNotes,
    deleteNotesByImportBatch,
  };
}
