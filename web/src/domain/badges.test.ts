import { describe, expect, it } from 'vitest';

import { BADGE_IDS, badgesOf, earnedBadges, levelOf, nextLevelAt } from './badges';
import type { ContributionLike } from './badges';

const c = (over: Partial<ContributionLike> = {}): ContributionLike => ({
  counts: {},
  edits: 0,
  rejects: 0,
  reviews: 0,
  approvedEdits: 0,
  ...over,
});

describe('levelOf', () => {
  it('承認されていなければ 0 のまま', () => {
    // §3.2-1: fixed にしただけでは 1 点も入らない
    expect(levelOf(0)).toBe(0);
    expect(levelOf(c({ edits: 5000 }).approvedEdits)).toBe(0);
  });

  it('対数で上がる (先行者と後発の差が桁で縮む)', () => {
    expect(levelOf(1)).toBe(1);
    expect(levelOf(2)).toBe(2);
    expect(levelOf(3)).toBe(2);
    expect(levelOf(4)).toBe(3);
    expect(levelOf(1024)).toBe(11);
  });

  it('上限が無い', () => {
    expect(levelOf(10 ** 6)).toBeGreaterThan(levelOf(10 ** 5));
  });

  it('次のレベルに要る点数を返す', () => {
    expect(nextLevelAt(0)).toBe(1);
    expect(nextLevelAt(1)).toBe(2);
    expect(nextLevelAt(5)).toBe(8);
  });
});

describe('badgesOf', () => {
  it('却下を 1 件でもすれば「初めての却下」が付く', () => {
    // §3.2-2 の誘導そのもの
    const ids = earnedBadges(c({ rejects: 1 })).map((b) => b.id);
    expect(ids).toContain('firstReject');
    expect(ids).not.toContain('rejects25');
  });

  it('修正をいくら重ねても却下・レビューのバッジは付かない', () => {
    // 量ではなく行動の種類に付ける (§3.3)
    expect(earnedBadges(c({ edits: 10_000, approvedEdits: 99 }))).toEqual([]);
  });

  it('レビューの数で段階的に付く', () => {
    expect(earnedBadges(c({ reviews: 1 })).map((b) => b.id)).toEqual(['firstReview']);
    expect(earnedBadges(c({ reviews: 50 })).map((b) => b.id)).toEqual([
      'firstReview',
      'reviews50',
    ]);
  });

  it('花押は kao.add の数で見る', () => {
    expect(earnedBadges(c({ counts: { 'kao.add': 100 } })).map((b) => b.id)).toEqual(['kao100']);
    expect(earnedBadges(c({ counts: { 'kao.edit': 500 } }))).toEqual([]);
  });

  it('承認済みのバッジは approvedEdits で見る (fixed の数ではない)', () => {
    expect(earnedBadges(c({ edits: 999, approvedEdits: 0 }))).toEqual([]);
    expect(earnedBadges(c({ edits: 0, approvedEdits: 100 })).map((b) => b.id)).toEqual([
      'approved100',
    ]);
  });

  it('未獲得でも進み具合を返す', () => {
    const b = badgesOf(c({ reviews: 10 })).find((x) => x.id === 'reviews50');
    expect(b).toEqual({ id: 'reviews50', earned: false, have: 10, need: 50 });
  });

  it('id は文言と 1 対 1 (messages に全部あること)', () => {
    expect(new Set(BADGE_IDS).size).toBe(BADGE_IDS.length);
  });
});
