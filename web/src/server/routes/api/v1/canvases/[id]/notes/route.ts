import { NoteInputError, parseNoteCreate } from '@/domain/noteInput';
import {
  HttpError,
  jsonResponse,
  readJson,
  requireCanvasRole,
  withAuth,
  withOptionalAuth,
} from '@/lib/api-route';

/**
 * コマの自由注記 (notes, migration 0032) の一覧。公開プロジェクトなら未ログインでも読める。
 * 座標は画像のピクセル (canvas.width / canvas.height と同じ系)。
 *
 *   GET /api/v1/canvases/{id}/notes   → { canvas: {id, width, height, imageUrl}, notes }
 */
export const GET = withOptionalAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'viewer');
  const notes = await ctx.repo.listNotes(id);
  return jsonResponse({
    canvas: { id: canvas.id, width: canvas.width, height: canvas.height, imageUrl: canvas.imageUrl },
    notes,
  });
});

/**
 * 注記を 1 つ足す (エディタで矩形・多角形を描いた時)。editor 以上。
 *
 * body: { shape: 'rect', b: [x1,y1,x2,y2] } または { shape: 'polygon', points: [[x,y],...] }
 *       + 任意で body, bodyFormat ('plain'|'html'), metadata [{label,value}], tags [..]
 * HTML の本文は保存前に許可した要素だけに整える (domain/noteHtml.ts)。
 *
 * `provenance` / `sourceRef` は、取り消し (C1) で消した注記を元の姿で戻すためだけの拡張
 * (POST /canvases/{id}/kaos と同じ考え方)。
 *
 * コマの revision は進めない。注記は控え (snapshots) にも状態 (untouched…) にも入らないので、
 * canvases の行を書き換えない (1 回の保存で書く行を増やさない)。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);
  let input;
  try {
    input = parseNoteCreate(body);
  } catch (e) {
    if (e instanceof NoteInputError) throw new HttpError(400, e.message);
    throw e;
  }
  const note = await ctx.repo.createNote(id, canvas.projectId, input, ctx.user.id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    { canvasId: id, kind: 'note.add', refId: note.id, after: { shape: note.shape, b: note.b } },
  ]);
  return jsonResponse({ note }, 201);
});
