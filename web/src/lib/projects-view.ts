/**
 * プロジェクト一覧の中身。**画面 (/projects) と API (GET /api/v1/projects) が同じ関数を通る。**
 *
 * 以前は画面だけが未読数・管理者向けの全件一覧を自前で組み立てていて、
 * API には同じものが無かった (画面で見えるのに API で取れない)。
 * 一覧に何かを足すときは、ここに足せば両方に出る。
 */

import type { AdminProjectSummary, ProjectSummary, Repository, User } from '@/storage/types';

export interface ProjectListItem extends ProjectSummary {
  /** 自分宛ての未読の数 (ヘッダの合計の内訳) */
  unread: number;
}

export interface ProjectList {
  projects: ProjectListItem[];
  /** 管理者が `includeOthers` を付けた時だけ。参加していないプロジェクト (閲覧のみ) */
  others?: AdminProjectSummary[];
}

export async function listProjectsView(
  repo: Repository,
  user: User,
  opts: { includeOthers?: boolean } = {},
): Promise<ProjectList> {
  const withOthers = Boolean(opts.includeOthers && user.isAdmin);
  const [projects, unreadRows, all] = await Promise.all([
    repo.listProjectsForUser(user.id),
    repo.countUnreadByProject(user.id),
    withOthers ? repo.listAllProjects(user.id) : Promise.resolve(null),
  ]);
  const unread = new Map(unreadRows.map((r) => [r.projectId, r.unread]));
  return {
    projects: projects.map((p) => ({ ...p, unread: unread.get(p.id) ?? 0 })),
    ...(all ? { others: all.filter((p) => p.role === null) } : {}),
  };
}
