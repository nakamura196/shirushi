/**
 * 校訂段階の遷移規則 (docs/COLLABORATION.md §2)。
 *
 * 純関数にしてあるのは、**この規則がこの仕組みの要**だから。
 * 「editor は申告まで、承認は reviewer 以上」が崩れると、`approved` が
 * 「誰か 1 人が自分で立てた旗」に戻り、書き出しの選別基準として使えなくなる。
 * ルートに埋めるとブラウザを立ち上げないと確かめられないので、ここで切り出して
 * review.test.ts が全組み合わせを見る。
 */

import type { CanvasStatus, Role } from '@/storage/types';
import { canReviewRole } from '@/storage/types';

export type TransitionDenial = 'approve_needs_reviewer' | 'unapprove_needs_reviewer';

/**
 * `from` から `to` への遷移が許されるか。
 * 許されない場合は理由を返す (呼び出し側が 403 のメッセージに使う)。
 */
export function checkTransition(
  from: CanvasStatus,
  to: CanvasStatus,
  role: Role | null,
): TransitionDenial | null {
  const reviewing = canReviewRole(role);

  // 承認を立てられるのは reviewer 以上だけ。editor ができるのは needs_review の申告まで。
  if (to === 'approved' && !reviewing) return 'approve_needs_reviewer';

  // 承認済みを引き剥がせるのも reviewer 以上だけ。そうでないと、承認を避けたい人が
  // 自分で in_progress に戻して作業を続けられてしまい、承認の段が素通りになる。
  if (from === 'approved' && to !== 'approved' && !reviewing) return 'unapprove_needs_reviewer';

  return null;
}

/**
 * その遷移を activity にどの種類で残すか。
 *
 * すべて `canvas.status` に潰すと、承認と単なる作業中への変更が区別できず、
 * 貢献集計 (§3) が「レビューした人」を数えられない。
 */
export function transitionKind(
  from: CanvasStatus,
  to: CanvasStatus,
  reviewing = false,
): 'canvas.approve' | 'canvas.unapprove' | 'canvas.submit' | 'canvas.status' {
  if (to === 'approved') return 'canvas.approve';
  if (from === 'approved') return 'canvas.unapprove';
  // 確認待ちをレビュアが戻すのも差し戻し。以前は一度承認してからでないと戻せず、
  // 「承認したくないのに最初に押すのが承認」になっていた (2026-09 ペルソナ評価 S-13)。
  // editor が同じ遷移をするのは自分の依頼の取り下げなので、レビューには数えない。
  if (from === 'needs_review' && to !== 'needs_review' && reviewing) return 'canvas.unapprove';
  if (to === 'needs_review') return 'canvas.submit';
  return 'canvas.status';
}

/** 承認印の付け外しを伴うか (reviewed_by を動かす必要があるか)。 */
export const touchesReviewStamp = (from: CanvasStatus, to: CanvasStatus): boolean =>
  to === 'approved' || from === 'approved';
