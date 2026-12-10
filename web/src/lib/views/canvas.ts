/**
 * The canvas page (/canvases/:id). **The Next page and GET /api/ui/canvases/:id call the same function.**
 *
 * Only data: no translated labels, no hrefs. The page builds those (on the server today, in the SPA later).
 * Worker names are hidden here, before the data leaves the server (lib/worker-names.ts).
 *
 * Two shapes, as the page has two screens: the koui check screen (project.workflow === 'koui')
 * and the editor.
 */

import { missingRequired, type FieldDef } from '@/domain/fields';
import { deserializeMetadata } from '@/domain/metadata';
import { resolveTask } from '@/domain/task';
import { OUTSIDER_WORKER_LABEL, hideUserNames } from '@/lib/worker-names';
import type { Canvas, CharAnnotation as Char, KaoAnnotation as Kao, Project } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

export interface CanvasLink {
  id: string;
  label: string;
}

export interface KouiHoldReply {
  id: string;
  body: string;
  userId: string;
  userName: string;
  createdAt: string;
}

/**
 * A "please look" comment on one row, with its replies.
 * Resolved holds are included too (`resolvedAt` set) so a link from a notice lands somewhere;
 * only open ones mark a row as held.
 */
export interface KouiHold {
  id: string;
  charId: string;
  body: string;
  userId: string;
  userName: string;
  createdAt: string;
  resolvedAt: string | null;
  resolution: string | null;
  replies: KouiHoldReply[];
  /** The viewer took part and someone else replied after they last read / wrote. */
  unread: boolean;
}

export interface KouiCanvasView {
  kind: 'koui';
  viewer: ViewerFlags;
  canvas: Pick<Canvas, 'id' | 'label' | 'imageUrl' | 'width' | 'height' | 'sourceId'>;
  project: Pick<Project, 'id' | 'title'>;
  hasGuidelines: boolean;
  sourceTitle: string;
  chars: Char[];
  holds: KouiHold[];
  prev: CanvasLink | null;
  next: CanvasLink | null;
  /**
   * 次の頁の紙面。校異欄が【續…頁】で次の頁へ続く行 (枠なし) を選んだとき、
   * 「続きの頁を見る」で右の画像だけを切り替えるのに使う。帖の最後の頁では次の帖の最初の頁。
   */
  nextPage: Pick<Canvas, 'label' | 'imageUrl' | 'width'> | null;
}

export interface EditorCanvasView {
  kind: 'editor';
  viewer: ViewerFlags;
  canvas: Canvas;
  /** For the breadcrumb (project › source). Empty when the source is gone. */
  sourceTitle: string;
  /** The page resolves the task and vocabulary from it, in the viewer's language (domain/task.ts). */
  project: Project;
  chars: Char[];
  kaos: Kao[];
  prev: CanvasLink | null;
  next: CanvasLink | null;
  /** Only for projects with region classes: where Enter goes after the last box is checked. */
  nextToCheck: CanvasLink | null;
  /** Required canvas fields that are still empty. */
  missingCanvasFields: FieldDef[];
}

export type CanvasView = KouiCanvasView | EditorCanvasView;

export async function canvasView(a: ViewAccess & { canvas: Canvas }): Promise<CanvasView> {
  const { repo, project, canvas } = a;
  const id = canvas.id;
  const viewer = viewerFlags(a);

  if (project.workflow === 'koui') {
    const [chars, neighbors, source, comments, unreadThreads] = await Promise.all([
      repo.listChars(id),
      repo.neighborCanvases(id),
      repo.findSource(canvas.sourceId),
      repo.listComments(id),
      a.user && a.role
        ? repo.listUnreadThreads(a.user.id, project.id, { canvasId: id })
        : Promise.resolve([]),
    ]);
    // On the last page of a source, the continuation is the next source's first page, since page numbers
    // run on across sources. Only when its number is this page + 1: a gap in the data (p.1375 -> p.1381)
    // would show the wrong page. The extra query runs only on last pages.
    const nextPage = neighbors.next ?? continuingPage(canvas.label, await repo.firstCanvasOfNextSource(id));
    const unreadIds = new Set(unreadThreads.map((t) => t.holdId));
    // 保留 = 行を名指しした「見てほしい」コメント。解いたものも返す (open かどうかは resolvedAt で見る)
    const visible = hideUserNames(comments, viewer.seesMembers, OUTSIDER_WORKER_LABEL);
    const repliesOf = new Map<string, KouiHoldReply[]>();
    for (const c of visible) {
      if (!c.parentId) continue;
      const list = repliesOf.get(c.parentId) ?? [];
      list.push({ id: c.id, body: c.body, userId: c.userId, userName: c.userName, createdAt: c.createdAt });
      repliesOf.set(c.parentId, list);
    }
    const holds: KouiHold[] = visible
      .filter((c) => !c.parentId && c.targetKind === 'char' && c.targetId && c.asksHelp)
      .map((c) => ({
        id: c.id,
        charId: c.targetId!,
        body: c.body,
        userId: c.userId,
        userName: c.userName,
        createdAt: c.createdAt,
        resolvedAt: c.resolvedAt,
        resolution: c.resolution,
        replies: repliesOf.get(c.id) ?? [],
        unread: unreadIds.has(c.id),
      }));
    return {
      kind: 'koui',
      viewer,
      canvas: { id: canvas.id, label: canvas.label, imageUrl: canvas.imageUrl, width: canvas.width, height: canvas.height, sourceId: canvas.sourceId },
      project: { id: project.id, title: project.title },
      hasGuidelines: project.guidelines.trim() !== '',
      sourceTitle: source?.title ?? '',
      chars,
      holds,
      prev: link(neighbors.prev),
      next: link(neighbors.next),
      nextPage: nextPage ? { label: nextPage.label, imageUrl: nextPage.imageUrl, width: nextPage.width } : null,
    };
  }

  const canvasDefs = project.fields?.canvas ?? [];
  const [chars, kaos, neighbors, toCheck, canvasMetadataRaw, source] = await Promise.all([
    repo.listChars(id),
    repo.listKaos(id),
    repo.neighborCanvases(id),
    // 種類を設定したプロジェクトだけ。写真の枠を見終えたあとの Enter で移る先。
    // (multiClass does not depend on the language.)
    resolveTask(project, 'ja').multiClass ? repo.nextCanvasToCheck(id) : Promise.resolve(null),
    // 必須の項目があるときだけ、未入力かどうかを見るために読む (1 行)。
    canvasDefs.some((d) => d.required) ? repo.getCanvasMetadata(id) : Promise.resolve(null),
    repo.findSource(canvas.sourceId),
  ]);
  return {
    kind: 'editor',
    viewer,
    canvas,
    sourceTitle: source?.title ?? '',
    project,
    chars,
    kaos,
    prev: link(neighbors.prev),
    next: link(neighbors.next),
    nextToCheck: link(toCheck),
    missingCanvasFields: missingRequired(canvasDefs, deserializeMetadata(canvasMetadataRaw).metadata),
  };
}

/** The page number in a label such as "p.1375" (the last run of digits), or null. */
export function pageNumber(label: string): number | null {
  const m = label.match(/(\d+)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

/** `next` only when its page number directly follows `label`'s. */
export function continuingPage<T extends { label: string }>(label: string, next: T | null): T | null {
  if (!next) return null;
  const a = pageNumber(label);
  const b = pageNumber(next.label);
  return a !== null && b === a + 1 ? next : null;
}

function link(c: { id: string; label: string } | null | undefined): CanvasLink | null {
  return c ? { id: c.id, label: c.label } : null;
}
