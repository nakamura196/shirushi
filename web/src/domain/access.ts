/**
 * 「読めるか / 書けるか」の判定 (docs/DATA_MODEL.md 認可)。
 *
 * **画面 (`auth/index.ts`) と API (`lib/api.ts`) の 2 箇所に同じ規則があり、
 * 実際にずれていた。** API 側は「公開プロジェクトなら未ログインでも viewer 相当」を
 * 見ていたが、画面側は `role === null` で一律 404 にしていたため、
 * 公開プロジェクトを URL で渡しても相手には見えなかった。
 *
 * 規則を 1 つにまとめて両方から呼ぶ。ここが唯一の判定。
 */

import type { Role, Visibility } from '@/storage/types';

/** 順位。viewer < editor < reviewer < owner。 */
export const RANK: Record<Role, number> = { viewer: 1, editor: 2, reviewer: 3, owner: 4 };

/**
 * `min` の権限を満たすか。
 *
 * **公開プロジェクトの閲覧だけは role が無くても通す。** 「誰でも閲覧可」の意味は
 * まさにそれで、ここを塞ぐと visibility = 'public' が何も意味しなくなる。
 * 書き込み (editor 以上) は公開でもメンバーであることを要求する。
 *
 * **管理者 (`isAdmin`) も閲覧だけ通す。** 限定プロジェクトでも見られるが、
 * 書き込みはメンバーとしての role が要る (migrations/0012)。
 */
export function satisfiesRole(
  role: Role | null,
  visibility: Visibility,
  min: Role,
  isAdmin = false,
): boolean {
  if (role !== null && RANK[role] >= RANK[min]) return true;
  return min === 'viewer' && (visibility === 'public' || isAdmin);
}

/**
 * 満たさない時に返すべき HTTP ステータス。
 *
 * **見えない相手には 404。** メンバーですらない人に 403 を返すと
 * 「その ID は存在する」ことが漏れるので、存在しない ID と区別がつかないようにする。
 * 中にいる人 (role がある) が権限不足なだけなら、隠す意味がないので 403。
 */
export function denialStatus(role: Role | null): 404 | 403 {
  return role === null ? 404 : 403;
}

/**
 * メンバーの一覧 (名前とメールアドレス) を見てよいか。
 *
 * 公開プロジェクトの「読める」は画像と注記の話で、誰が参加しているかまでは含まない。
 * 来訪者に見せると、作業者のメールアドレスが外から読めてしまう。
 */
export function canSeeMembers(role: Role | null, isAdmin = false): boolean {
  return role !== null || isAdmin;
}
