import { describe, expect, it } from 'vitest';

import { checkTransition, touchesReviewStamp, transitionKind } from './review';
import type { CanvasStatus, Role } from '@/storage/types';

const STATUSES: CanvasStatus[] = ['untouched', 'in_progress', 'needs_review', 'approved'];
const ROLES: Role[] = ['viewer', 'editor', 'reviewer', 'owner'];

describe('checkTransition', () => {
  it('editor は「確認待ち」までは自分で立てられる', () => {
    expect(checkTransition('in_progress', 'needs_review', 'editor')).toBeNull();
    expect(checkTransition('untouched', 'needs_review', 'editor')).toBeNull();
  });

  it('editor は承認できない — ここが崩れると approved が意味を失う', () => {
    expect(checkTransition('needs_review', 'approved', 'editor')).toBe('approve_needs_reviewer');
    expect(checkTransition('in_progress', 'approved', 'editor')).toBe('approve_needs_reviewer');
  });

  it('editor は承認済みを差し戻せない (承認の段を素通りできてしまうため)', () => {
    expect(checkTransition('approved', 'in_progress', 'editor')).toBe('unapprove_needs_reviewer');
  });

  it('reviewer と owner は承認も差し戻しもできる', () => {
    for (const role of ['reviewer', 'owner'] as Role[]) {
      expect(checkTransition('needs_review', 'approved', role)).toBeNull();
      expect(checkTransition('approved', 'in_progress', role)).toBeNull();
    }
  });

  it('editor は自分の依頼を取り下げられる (承認済みでなければ自由)', () => {
    expect(checkTransition('needs_review', 'in_progress', 'editor')).toBeNull();
  });

  it('承認を立てられるのは reviewer 以上だけ、という不変条件が全組み合わせで成り立つ', () => {
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        for (const role of ROLES) {
          const ok = checkTransition(from, to, role) === null;
          const priv = role === 'reviewer' || role === 'owner';
          if (to === 'approved' && !priv) expect(ok).toBe(false);
          if (from === 'approved' && to !== 'approved' && !priv) expect(ok).toBe(false);
          if (priv) expect(ok).toBe(true);
        }
      }
    }
  });
});

describe('transitionKind', () => {
  it('承認・差し戻し・申告を別々に記録する (貢献集計が区別できるように)', () => {
    expect(transitionKind('needs_review', 'approved')).toBe('canvas.approve');
    expect(transitionKind('approved', 'in_progress')).toBe('canvas.unapprove');
    expect(transitionKind('in_progress', 'needs_review')).toBe('canvas.submit');
    expect(transitionKind('untouched', 'in_progress')).toBe('canvas.status');
  });

  it('承認済みからの遷移は、行き先が何であれ差し戻しとして残る', () => {
    expect(transitionKind('approved', 'untouched')).toBe('canvas.unapprove');
    expect(transitionKind('approved', 'needs_review')).toBe('canvas.unapprove');
  });

  it('確認待ちをレビュアが戻すと差し戻し、editor が戻すと取り下げ (レビューに数えない)', () => {
    expect(transitionKind('needs_review', 'in_progress', true)).toBe('canvas.unapprove');
    expect(transitionKind('needs_review', 'in_progress', false)).toBe('canvas.status');
    expect(transitionKind('needs_review', 'in_progress')).toBe('canvas.status');
  });
});

describe('touchesReviewStamp', () => {
  it('承認印に触る遷移だけ true', () => {
    expect(touchesReviewStamp('needs_review', 'approved')).toBe(true);
    expect(touchesReviewStamp('approved', 'in_progress')).toBe(true);
    expect(touchesReviewStamp('in_progress', 'needs_review')).toBe(false);
    expect(touchesReviewStamp('untouched', 'in_progress')).toBe(false);
  });
});
