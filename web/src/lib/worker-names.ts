/**
 * 作業者の名前と顔写真を、メンバー外の人に見せないための部品。
 *
 * 公開プロジェクトで公開しているのは史料と注記で、誰が作業したかまでは含まない。
 * Google で入った人の名前は本名なので、ログインできれば誰でも読める状態にしない。
 * 見てよい人の判定は `canSeeMembers` (メンバーとサイト管理者) と同じ。
 *
 * 画面で隠すだけでは足りない。API の応答と、サーバーから画面へ渡すデータに入っていれば読める。
 * そのため、外へ出す直前に消す。userId は残す。本人を特定できない値で、
 * 同じ人の行をまとめる表示に要るため。
 */

import type { KouiClaim, KouiPageProgress, KouiProgress } from '@/storage/types';

/** 校異の画面は「〜さん」と続けて書くので、空ではなくこの語で置き換える。 */
export const OUTSIDER_WORKER_LABEL = '作業者';

/** 履歴・集計・コメントの行から名前を消す。空にすると画面は既定の「—」を出す。 */
export function hideUserNames<T extends { userName: string }>(
  rows: T[],
  canSee: boolean,
  label = '',
): T[] {
  return canSee ? rows : rows.map((r) => ({ ...r, userName: label }));
}

const hideClaim = (c: KouiClaim): KouiClaim => ({ ...c, name: OUTSIDER_WORKER_LABEL, picture: null });

/** 校異の入口に渡す進み具合 (作業者の順位と、いま作業中の人)。 */
export function hideKouiProgressNames(p: KouiProgress, canSee: boolean): KouiProgress {
  if (canSee) return p;
  return {
    ...p,
    workers: p.workers.map((w) => ({ ...w, name: OUTSIDER_WORKER_LABEL, picture: null })),
    active: p.active.map(hideClaim),
  };
}

/** 帖の画面に渡す頁の一覧 (頁ごとの作業中の札)。 */
export function hideKouiPageNames(pages: KouiPageProgress[], canSee: boolean): KouiPageProgress[] {
  if (canSee) return pages;
  return pages.map((p) => (p.claim ? { ...p, claim: hideClaim(p.claim) } : p));
}
