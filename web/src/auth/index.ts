/**
 * 認可。Firestore 版で firestore.rules に書いていた規則を、そのままここへ移したもの。
 *
 * 規則:
 *   - owner    … 何でもできる。プロジェクトの削除・権限の付け替え
 *   - reviewer … editor の全部 + コマの承認・差し戻し (docs/COLLABORATION.md §2)
 *   - editor   … 注記の作成・修正・削除、コマの登録。「完了」の申告まで
 *   - viewer   … 閲覧のみ
 *   - visibility = 'public' のプロジェクトは、ログインしていなくても閲覧できる
 *
 * **見えないものは 404 で返す。** 他人のプロジェクト ID を突いた時に 403 を返すと
 * 「その ID は存在する」ことが漏れる。存在しない ID と区別がつかないようにする
 * (yoyaku-board の requireOwned* と同じ方針)。
 */

import { getRepository } from '@/storage';
import { denialStatus, satisfiesRole } from '@/domain/access';
import { canEditRole, canReviewRole } from '@/storage/types';
import type { Project, Repository, Role, User } from '@/storage/types';
import { clearSession, readSession } from './session';

import { HttpError } from './http-error';

export { HttpError };

export interface Actor {
  user: User;
  repo: Repository;
}

/**
 * Cookie の持ち主。**Cookie からログイン中の人を割り出すのは必ずここを通す。**
 * 発行後にログアウトされた Cookie (世代番号が古いもの) は、未ログインとして扱う。
 */
export async function sessionUser(repo?: Repository): Promise<User | null> {
  const session = await readSession();
  if (!session.userId) return null;
  // Cookie が無ければ DB に触らない。ビルド時の書き出しには DB が無く、先に繋ぐと落ちる。
  const user = await (repo ?? (await getRepository())).findUser(session.userId);
  return user && user.sessionVersion === session.sessionVersion ? user : null;
}

/** 現在のログインユーザー。未ログインなら null。 */
export async function currentUser(): Promise<User | null> {
  return sessionUser();
}

/**
 * ログアウト。その人が発行済みの Cookie を全端末の分まで無効にして、このブラウザからも消す。
 *
 * 無効にできるのは、まだ有効な Cookie でログアウトしたときだけ。古い Cookie でも番号を進められると、
 * 写し取った古い値を持つ人が、本人を何度でもログアウトさせられる。
 * DB が失敗しても、このブラウザの Cookie は消す (ログアウトのボタンが効かないのが一番困る)。
 */
export async function logout(): Promise<void> {
  try {
    const repo = await getRepository();
    const user = await sessionUser(repo);
    if (user) await repo.revokeSessions(user.id);
  } catch (e) {
    console.error('[auth] failed to revoke sessions on logout', e);
  }
  await clearSession();
}

export async function requireUser(): Promise<Actor> {
  const [user, repo] = await Promise.all([currentUser(), getRepository()]);
  if (!user) throw new HttpError(401, 'ログインが必要です');
  return { user, repo };
}

export interface ProjectAccess {
  user: User | null;
  repo: Repository;
  project: Project;
  /** メンバーでなければ null (public プロジェクトを未ログインで見ている場合など) */
  role: Role | null;
  canEdit: boolean;
  /** コマを承認・差し戻しできるか (reviewer 以上) */
  canReview: boolean;
  isOwner: boolean;
}

/**
 * プロジェクトへのアクセスを解決する。
 * `min` を渡すとその権限を満たさない場合に投げる (満たさない = 見えない扱い)。
 */
export async function requireProject(projectId: string, min?: Role): Promise<ProjectAccess> {
  const repo = await getRepository();
  const project = await repo.findProject(projectId);
  if (!project) throw new HttpError(404, 'プロジェクトが見つかりません');

  const user = await sessionUser(repo);
  const role = user ? await repo.roleOf(projectId, user.id) : null;

  // 判定は domain/access.ts が唯一の規則。ここに書き下すと API 側 (lib/api.ts) と
  // ずれる — 実際にずれていて、**公開プロジェクトが未ログインで開けなかった**
  // (min='viewer' でも role === null で 404 にしていた)。
  if (!satisfiesRole(role, project.visibility, min ?? 'viewer', user?.isAdmin)) {
    throw new HttpError(
      denialStatus(role),
      role === null ? 'プロジェクトが見つかりません' : 'この操作を行う権限がありません',
    );
  }

  return {
    user,
    repo,
    project,
    role,
    canEdit: canEditRole(role),
    canReview: canReviewRole(role),
    isOwner: role === 'owner',
  };
}

/** コマ経由でプロジェクトの権限を解決する (エディタや API で使う)。 */
export async function requireCanvas(canvasId: string, min?: Role) {
  const repo = await getRepository();
  const canvas = await repo.findCanvas(canvasId);
  if (!canvas) throw new HttpError(404, 'コマが見つかりません');
  const access = await requireProject(canvas.projectId, min);
  return { ...access, canvas };
}

/**
 * 注記 (文字 / 花押) 経由で権限を解決する。
 * 注記の id だけを持って API を叩かれても、必ずプロジェクトの権限まで遡って確認する。
 */
export async function requireCharAccess(charId: string, min: Role = 'editor') {
  const repo = await getRepository();
  const row = await repo.findChar(charId);
  if (!row) throw new HttpError(404, '注記が見つかりません');
  const access = await requireCanvas(row.canvasId, min);
  return { ...access, char: row };
}

export async function requireKaoAccess(kaoId: string, min: Role = 'editor') {
  const repo = await getRepository();
  const row = await repo.findKao(kaoId);
  if (!row) throw new HttpError(404, '注記が見つかりません');
  const access = await requireCanvas(row.canvasId, min);
  return { ...access, kao: row };
}
