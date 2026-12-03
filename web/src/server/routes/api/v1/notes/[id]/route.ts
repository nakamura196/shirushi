import { NoteInputError, parseNotePatch } from '@/domain/noteInput';
import { HttpError, jsonResponse, readJson, requireCanvasRole, withAuth } from '@/lib/api-route';
import type { NoteAnnotation } from '@/storage/types';

/**
 * 自由注記 (notes, migration 0032) 1 件の修正と削除。editor 以上 (注記のコマのプロジェクトで)。
 *
 *   PATCH  /api/v1/notes/{id}   body の項目だけを直す (shape / b / points / body / bodyFormat / metadata / tags)
 *   DELETE /api/v1/notes/{id}
 *
 * **値が変わらなければ何も書かない** (storage/d1/notes.ts の updateNote)。そのときは履歴も残さない。
 * 履歴 (note.edit) の before/after には、変わった項目だけを入れる (本文を毎回丸ごと 2 つ持たないため)。
 */

const PICK = ['shape', 'points', 'b', 'body', 'bodyFormat', 'metadata', 'tags', 'provenance'] as const;

function diff(before: NoteAnnotation, after: NoteAnnotation) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of PICK) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}

export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const current = await ctx.repo.findNote(id);
  if (!current) throw new HttpError(404, '注記が見つかりません');
  const { canvas } = await requireCanvasRole(ctx, current.canvasId, 'editor');

  const body = await readJson(req);
  let patch;
  try {
    patch = parseNotePatch(body, current.bodyFormat);
  } catch (e) {
    if (e instanceof NoteInputError) throw new HttpError(400, e.message);
    throw e;
  }
  const res = await ctx.repo.updateNote(id, patch, ctx.user.id);
  if (!res) throw new HttpError(404, '注記が見つかりません');
  if (res.after !== res.before) {
    const d = diff(res.before, res.after);
    await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
      { canvasId: current.canvasId, kind: 'note.edit', refId: id, before: d.before, after: d.after },
    ]);
  }
  return jsonResponse({ note: res.after });
});

export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const before = await ctx.repo.findNote(id);
  if (!before) throw new HttpError(404, '注記が見つかりません');
  const { canvas } = await requireCanvasRole(ctx, before.canvasId, 'editor');
  await ctx.repo.deleteNote(id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: before.canvasId,
      kind: 'note.delete',
      refId: id,
      before: { shape: before.shape, b: before.b, points: before.points, body: before.body, bodyFormat: before.bodyFormat },
    },
  ]);
  return jsonResponse({ ok: true });
});
