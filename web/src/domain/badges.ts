/**
 * レベルとバッジ (docs/COLLABORATION.md §3.3)。
 *
 * **専用テーブルは持たない。** `activity` の集計 (`contributions()`) から毎回導く。
 * 溜め込んだ点は「取り消された承認」を反映できないが、導出なら常に現在の状態と一致する。
 *
 * 設計の要点は §3.2 の 3 原則をそのまま形にすること:
 *
 *   1. 点は**承認された時点**で入る → レベルの元は `approvedEdits` だけ。
 *      `fixed` にしただけでは 1 点も入らない。量を稼いでも雑なら承認されない
 *   2. **却下も同額**。ハードネガティブは学習データの片翼で、無報酬にすると
 *      誰も「これは違う」と言わなくなり、検出器は系統的な誤検出を永久に学べない
 *   3. **レビュー自体を評価する**。でないと誰も reviewer をやらず、承認が
 *      ボトルネックになって全体が止まる
 *
 * バッジは**量ではなく行動の種類**に付ける。「初めての却下」があるのは、
 * 却下という行動を 1 度でも経験してもらうため (2 の誘導)。
 */

export interface ContributionLike {
  counts: Record<string, number>;
  edits: number;
  rejects: number;
  reviews: number;
  approvedEdits: number;
}

/**
 * レベル。**承認済み点数の対数で、上限は作らない。**
 *
 * 対数なのは、先に始めた人と後から入った人の差を「見た目の桁」で縮めるため。
 * 直線だと 1 万点の人と 100 点の人が並んだ瞬間に、後者は追いつけないと感じる。
 *
 *   0 点 → 0 / 1 点 → 1 / 2-3 → 2 / 4-7 → 3 / 1024 → 11
 */
export function levelOf(approvedEdits: number): number {
  if (approvedEdits < 1) return 0;
  return Math.floor(Math.log2(approvedEdits)) + 1;
}

/** 次のレベルに必要な点数。進み具合を出すため。 */
export function nextLevelAt(approvedEdits: number): number {
  return 2 ** levelOf(approvedEdits);
}

export interface Badge {
  id: string;
  earned: boolean;
  /** 進み具合。earned でも満額で返す (「あと何件」を出すため) */
  have: number;
  need: number;
}

/**
 * バッジの定義。**行動の種類**に付ける (§3.3)。
 * 数を増やす時も「たくさんやった」ではなく「その行動をした」に寄せること。
 */
const RULES: { id: string; need: number; of: (c: ContributionLike) => number }[] = [
  // §3.2-2 の誘導。「これは違う」を 1 度でも言ってもらうのが目的
  { id: 'firstReject', need: 1, of: (c) => c.rejects },
  { id: 'rejects25', need: 25, of: (c) => c.rejects },
  // §3.2-3 の誘導。レビューする側が居ないとワークフローが止まる
  { id: 'firstReview', need: 1, of: (c) => c.reviews },
  { id: 'reviews50', need: 50, of: (c) => c.reviews },
  // 花押は自動検出が無い間はすべて人手。手で描いた数を見せる
  { id: 'kao100', need: 100, of: (c) => c.counts['kao.add'] ?? 0 },
  // §3.2-1。承認されて初めて数える
  { id: 'approved100', need: 100, of: (c) => c.approvedEdits },
];

export function badgesOf(c: ContributionLike): Badge[] {
  return RULES.map((r) => {
    const have = r.of(c);
    return { id: r.id, earned: have >= r.need, have, need: r.need };
  });
}

/** 画面に出す用。獲得済みだけを、獲りたての順 (定義順) で。 */
export function earnedBadges(c: ContributionLike): Badge[] {
  return badgesOf(c).filter((b) => b.earned);
}

export const BADGE_IDS = RULES.map((r) => r.id);
