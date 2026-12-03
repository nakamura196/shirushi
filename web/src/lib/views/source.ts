/**
 * The source page (/projects/:id/sources/:sourceId). **The Next page and
 * GET /api/ui/projects/:id/sources/:sourceId call the same function.**
 *
 * Only data. Worker names are hidden here (lib/worker-names.ts). Two shapes: the koui sheet list
 * (project.workflow === 'koui' and no ?view=all) and the ordinary canvas list.
 *
 * Query parameters: view=all (koui projects: the ordinary list), page (1-based).
 */

import { deserializeMetadata } from '@/domain/metadata';
import { HttpError } from '@/auth/http-error';
import { hideKouiPageNames } from '@/lib/worker-names';
import type { Canvas, KouiPageProgress, Project, Source } from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';
import type { RawQuery } from './project';

/** コマ一覧は 1 ページ 48 件。 */
export const SOURCE_CANVASES_PER_PAGE = 48;

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? '';

export interface SourceLink {
  id: string;
  title: string;
}

export interface KouiSourceView {
  kind: 'koui';
  viewer: ViewerFlags;
  project: { id: string; title: string };
  source: SourceLink;
  pages: KouiPageProgress[];
  prev: SourceLink | null;
  next: SourceLink | null;
  me: string | null;
}

export interface CanvasListSourceView {
  kind: 'canvases';
  viewer: ViewerFlags;
  /** The page resolves the task and vocabulary from it, in the viewer's language (domain/task.ts). */
  project: Project;
  source: Source;
  page: number;
  pages: number;
  total: number;
  canvases: Canvas[];
  nextCanvasId: string | null;
  metadata: ReturnType<typeof deserializeMetadata>;
  prev: SourceLink | null;
  next: SourceLink | null;
}

export type SourceView = KouiSourceView | CanvasListSourceView;

/** Throws HttpError(404) when the source is not in the project. */
export async function sourceView(a: ViewAccess, sourceId: string, raw: RawQuery = {}): Promise<SourceView> {
  const { repo, project, user } = a;
  const id = project.id;
  const viewer = viewerFlags(a);
  const sources = await repo.listSources(id);
  const source = sources.find((s) => s.id === sourceId);
  if (!source) throw new HttpError(404, '史料が見つかりません');

  const i = sources.findIndex((s) => s.id === sourceId);
  const near = (s: (typeof sources)[number] | undefined): SourceLink | null => (s ? { id: s.id, title: s.title } : null);

  // 校異の確認のプロジェクトは専用の帖の画面。コマの一覧と資料情報は ?view=all に残す
  if (project.workflow === 'koui' && one(raw.view) !== 'all') {
    return {
      kind: 'koui',
      viewer,
      project: { id, title: project.title },
      source: { id: source.id, title: source.title },
      pages: hideKouiPageNames(await repo.kouiSourcePages(sourceId), viewer.seesMembers),
      prev: near(sources[i - 1]),
      next: near(sources[i + 1]),
      me: user?.id ?? null,
    };
  }
  const page = Math.max(1, Number(one(raw.page)) || 1);
  const [{ canvases, total }, metadataRaw, nextCanvasId] = await Promise.all([
    repo.listCanvasesPage(sourceId, (page - 1) * SOURCE_CANVASES_PER_PAGE, SOURCE_CANVASES_PER_PAGE),
    repo.getSourceMetadata(sourceId),
    // 「次のコマへ」で開くコマ。この史料の、承認済みでない最初のコマ
    repo.firstUnapprovedCanvas(id, sourceId),
  ]);
  return {
    kind: 'canvases',
    viewer,
    project,
    source,
    page,
    pages: Math.max(1, Math.ceil(total / SOURCE_CANVASES_PER_PAGE)),
    total,
    canvases,
    nextCanvasId,
    metadata: deserializeMetadata(metadataRaw),
    prev: near(sources[i - 1]),
    next: near(sources[i + 1]),
  };
}
