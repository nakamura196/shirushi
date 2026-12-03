/**
 * The project page (/projects/:id). **The Next page and GET /api/ui/projects/:id call the same function.**
 *
 * Only data: no translated labels, no hrefs. Worker names are hidden here (lib/worker-names.ts).
 * Two shapes: the koui entrance (project.workflow === 'koui' and no ?view=all) and the ordinary page.
 *
 * Query parameters (the same names in the page URL and in the API):
 *   view=all  koui projects: show the ordinary page
 *   q, stage, page, f0, f1, ...  filters of the source list (f<i> = value of project.facets[i])
 */

import { canSeeMembers } from '@/domain/access';
import { daysAgoIso, todayInTz } from '@/lib/clock';
import { OUTSIDER_WORKER_LABEL, hideKouiProgressNames, hideUserNames } from '@/lib/worker-names';
import {
  SOURCE_STAGES,
  type Canvas,
  type HelpRequest,
  type UnreadThread,
  type Invite,
  type KouiBuddyMember,
  type KouiProgress,
  type Member,
  type Project,
  type ProjectApiKeyRow,
  type Repository,
  type Source,
  type SourceListPage,
  type SourceStage,
} from '@/storage/types';
import { viewerFlags, type ViewAccess, type ViewerFlags } from './access';

import { RECENT_CAP, RECENT_DAYS, SOURCES_PER_PAGE } from '@/lib/project-limits';
import { KOUI_LEVEL_THRESHOLDS, nextThreshold } from '@/domain/koui-level';

export { RECENT_CAP, RECENT_DAYS, SOURCES_PER_PAGE };

export type RawQuery = Record<string, string | string[] | undefined>;

/** The query the page / endpoint was asked with, normalised. Filters are in project.facets order. */
export interface ProjectQuery {
  /** koui projects only: true = ?view=all */
  viewAll: boolean;
  q: string;
  stage: SourceStage | null;
  page: number;
  /** One entry per project facet ('' = not filtered). */
  facetParams: string[];
}

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? '';

/** The only place the project page's query is read (page and route share it). */
export function parseProjectQuery(raw: RawQuery, facets: string[]): ProjectQuery {
  const stageParam = one(raw.stage);
  return {
    viewAll: one(raw.view) === 'all',
    q: one(raw.q).trim(),
    stage: (SOURCE_STAGES as string[]).includes(stageParam) ? (stageParam as SourceStage) : null,
    page: Math.max(1, Number(one(raw.page)) || 1),
    facetParams: facets.map((_, i) => one(raw[`f${i}`])),
  };
}

/** URLSearchParams -> RawQuery (first value wins, as `one` does). */
export function rawQueryOf(params: URLSearchParams): RawQuery {
  const out: RawQuery = {};
  for (const k of new Set(params.keys())) out[k] = params.getAll(k);
  return out;
}

export interface KouiHomeView {
  kind: 'koui';
  viewer: ViewerFlags;
  project: Pick<Project, 'id' | 'title' | 'description'>;
  hasGuidelines: boolean;
  progress: KouiProgress;
  holds: (HelpRequest & { unread: boolean })[];
  /** Threads with replies the viewer has not read. Members only; null for visitors. */
  myReplies: { count: number; threads: UnreadThread[] } | null;
  today: string;
  /** The viewer's id when they have a role, else null. */
  me: string | null;
  /**
   * Members who are working here, for the "who is working" panel: name, picture, character, stage.
   * No counts. Members only; null for visitors and logged-out viewers (and for site admins who are not members).
   */
  buddies: KouiBuddyMember[] | null;
  /** The viewer's own level (checked rows, high-water). Members only; null otherwise. */
  myLevel: { level: number; checked: number; next: number | null; prev: number } | null;
}

export type RecentWorkView = Awaited<ReturnType<Repository['recentWork']>>;

export interface ProjectSourceRow {
  source: Source;
  /** First canvas of the source (for the thumbnail), if any. */
  thumb: Pick<Canvas, 'thumbData' | 'thumbUrl' | 'imageUrl'> | null;
  /** Checked share of boxes in this source, 0 when nothing to check. */
  checkPct: number;
}

export interface ProjectListView {
  kind: 'list';
  viewer: ViewerFlags;
  project: Project;
  query: ProjectQuery;
  nextCanvasId: string | null;
  totals: {
    canvases: number;
    approved: number;
    review: number;
    sources: number;
    sourcesDone: number;
    /** Percentage of approved canvases, 0..100. */
    pct: number;
    checkedBoxes: number;
    totalBoxes: number;
  };
  /** Per-person counts for the viewer (members only; null otherwise). */
  mine: { confirmed: number; fixed: number; added: number; canvases: number } | null;
  /** The viewer's id when they are a signed-in member (the "you" panel is shown). */
  myId: string | null;
  list: {
    rows: ProjectSourceRow[];
    total: number;
    pages: number;
    /** Sum of the per-stage counts (the "all" tab). */
    allCount: number;
    counts: SourceListPage['counts'];
    facets: SourceListPage['facets'];
    facetValues: SourceListPage['facetValues'];
  };
  /** Members only (null for visitors). */
  recent: RecentWorkView | null;
  /** Members and site admins only. */
  members: Member[];
  /** Owner only. */
  invites: Invite[];
  facetCandidates: { label: string; n: number }[];
  canvasLabels: { label: string; n: number }[];
  projectKeys: ProjectApiKeyRow[];
}

/** Place-point review entrance (workflow 'geo'). The counts are fetched by the page (GET geo-progress), not carried here. */
export interface GeoHomeView {
  kind: 'geo';
  viewer: ViewerFlags;
  project: Pick<Project, 'id' | 'title' | 'description'>;
}

export type ProjectView = KouiHomeView | GeoHomeView | ProjectListView;

export async function projectView(a: ViewAccess, raw: RawQuery = {}): Promise<ProjectView> {
  const { repo, project, user, role } = a;
  const id = project.id;
  const viewer = viewerFlags(a);
  const query = parseProjectQuery(raw, project.facets);

  // Place-point review projects have their own entrance (?view=all shows the ordinary page, as for koui).
  if (project.workflow === 'geo' && !query.viewAll) {
    return { kind: 'geo', viewer, project: { id, title: project.title, description: project.description } };
  }

  // 校異の確認のプロジェクトは、作業者の入口 (進み具合・順位) を出す。?view=all でふつうの画面
  if (project.workflow === 'koui' && !query.viewAll) {
    const [progress, holds, buddies, lv, unread] = await Promise.all([
      repo.kouiProgress(id, 200, user?.id ?? null),
      // 保留 = 行を名指しした「見てほしい」コメントで、まだ解いていないもの
      repo.listHelpRequests(id, 100),
      // Names and stages of other people: members only (a public project does not show who worked)
      role !== null ? repo.kouiBuddyMembers(id) : Promise.resolve(null),
      // The viewer's own level, for "how far to the next level" in the "you" panel
      role !== null && user ? repo.kouiMyLevel(id, user.id) : Promise.resolve(null),
      role !== null && user ? repo.listUnreadThreads(user.id, id, { limit: 100 }) : Promise.resolve(null),
    ]);
    const canSeeNames = canSeeMembers(role, user?.isAdmin);
    const unreadIds = new Set((unread ?? []).map((t) => t.holdId));
    return {
      kind: 'koui',
      viewer,
      project: { id, title: project.title, description: project.description },
      hasGuidelines: project.guidelines.trim() !== '',
      progress: hideKouiProgressNames(progress, canSeeNames),
      holds: hideUserNames(holds, canSeeNames, OUTSIDER_WORKER_LABEL)
        .filter((h) => h.targetKind === 'char' && h.targetId)
        .map((h) => ({ ...h, unread: unreadIds.has(h.id) })),
      myReplies: unread
        ? {
            count: unread.length,
            threads: unread.map((t) => ({
              ...t,
              lastReplierName: canSeeNames ? t.lastReplierName : OUTSIDER_WORKER_LABEL,
            })),
          }
        : null,
      today: todayInTz('Asia/Tokyo'),
      me: role ? (user?.id ?? null) : null,
      buddies,
      myLevel: lv
        ? {
            level: lv.level,
            checked: lv.bestChecked,
            next: nextThreshold(lv.level),
            prev: KOUI_LEVEL_THRESHOLDS[lv.level - 1] ?? 0,
          }
        : null,
    };
  }

  const { q, stage, page, facetParams } = query;
  const isOwner = viewer.isOwner;
  const filters = project.facets
    .map((label, i) => ({ label, value: facetParams[i] }))
    .filter((f) => f.value !== '');

  // メンバーの名前とメールアドレスは来訪者には渡さない。
  const showMembers = viewer.seesMembers;
  const [{ sources, total, counts, facets, facetValues }, members, invites, facetCandidates, canvasLabels, projectKeys] =
    await Promise.all([
      repo.listSourcesPage(id, {
        q,
        stage,
        filters,
        facets: project.facets,
        offset: (page - 1) * SOURCES_PER_PAGE,
        limit: SOURCES_PER_PAGE,
      }),
      showMembers ? repo.listMembers(id) : Promise.resolve([]),
      isOwner ? repo.listInvites(id) : Promise.resolve([]),
      isOwner ? repo.listSourceMetadataLabels(id) : Promise.resolve([]),
      isOwner ? repo.listCanvasMetadataLabels(id) : Promise.resolve([]),
      isOwner ? repo.listProjectApiKeys(id) : Promise.resolve([]),
    ]);
  const pages = Math.max(1, Math.ceil(total / SOURCES_PER_PAGE));
  const allCount = SOURCE_STAGES.reduce((acc, k) => acc + counts[k], 0);

  // 「最近の作業」はメンバーにだけ出す (公開プロジェクトの来訪者に作業者の名前と量を見せない)。
  const isMember = role !== null;
  const since = daysAgoIso(RECENT_DAYS);
  const [previews, checks, recent, allSources, nextCanvasId] = await Promise.all([
    repo.listCanvasPreviews(id, 1, sources.map((s) => s.id)),
    repo.countChecks(id),
    isMember ? repo.recentWork(id, since, RECENT_CAP) : Promise.resolve(null),
    // 上の数字 (承認したコマ・終えた史料) は絞り込みと関係なくプロジェクト全体
    repo.listSources(id),
    // 「続きから」で開くコマ。承認済みでない最初のコマ
    repo.firstUnapprovedCanvas(id),
  ]);
  const nAll = allSources.reduce((acc, x) => acc + x.nCanvases, 0);
  const nApproved = allSources.reduce((acc, x) => acc + x.nDone, 0);
  const nReview = allSources.reduce((acc, x) => acc + x.nReview, 0);
  const nSourcesDone = allSources.filter((x) => x.nCanvases > 0 && x.nDone >= x.nCanvases).length;

  // 「あなた」は最近の作業の自分の行から出す (無ければ 0)。メンバーでない来訪者には出さない。
  const myId = user?.id ?? null;
  const mineRow = recent && myId ? recent.users.find((u) => u.userId === myId) : undefined;
  const thumbBySource = new Map(previews.map((c) => [c.sourceId, c]));

  const rows: ProjectSourceRow[] = sources.map((s) => {
    const thumb = thumbBySource.get(s.id);
    const chk = checks.bySource[s.id];
    return {
      source: s,
      thumb: thumb ? { thumbData: thumb.thumbData, thumbUrl: thumb.thumbUrl, imageUrl: thumb.imageUrl } : null,
      checkPct: chk && chk.total > 0 ? Math.floor(((chk.fixed + chk.rejected) * 100) / chk.total) : 0,
    };
  });

  return {
    kind: 'list',
    viewer,
    project,
    query,
    nextCanvasId,
    totals: {
      canvases: nAll,
      approved: nApproved,
      review: nReview,
      sources: allSources.length,
      sourcesDone: nSourcesDone,
      pct: nAll ? (100 * nApproved) / nAll : 0,
      checkedBoxes: checks.project.fixed + checks.project.rejected,
      totalBoxes: checks.project.total,
    },
    mine: recent && myId
      ? {
          confirmed: mineRow?.confirmed ?? 0,
          fixed: mineRow?.fixed ?? 0,
          added: mineRow?.added ?? 0,
          canvases: mineRow?.canvases ?? 0,
        }
      : null,
    myId: recent && myId ? myId : null,
    list: { rows, total, pages, allCount, counts, facets, facetValues },
    recent,
    members,
    invites,
    facetCandidates,
    canvasLabels,
    projectKeys,
  };
}
