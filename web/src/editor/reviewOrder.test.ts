import { describe, expect, it } from 'vitest';

import type { KaoAnnotation, MachineVerdict } from '@/storage/types';
import { nextUnchecked, reviewOrder } from './reviewOrder';

const kao = (id: string, b: [number, number], over: Partial<KaoAnnotation> = {}, v?: MachineVerdict) =>
  ({
    id,
    canvasId: 'c1',
    b: [b[0], b[1], b[0] + 10, b[1] + 10],
    person: 'column',
    personId: null,
    detScore: 0.9,
    provenance: 'auto',
    note: null,
    autoPerson: null,
    autoB: null,
    machine: v ? { verdict: v, conf: null, reason: null, by: null, at: null } : null,
    updatedBy: null,
    updatedAt: '2026-09-28T00:00:00.000Z',
    ...over,
  }) as KaoAnnotation;

describe('reviewOrder', () => {
  it('機械が「違う」→「迷う」→ それ以外 の順、同じ組は上から下・左から右', () => {
    const ks = [
      kao('a', [0, 0], {}, 'accept'),
      kao('b', [50, 50], {}, 'reject'),
      kao('c', [0, 50]),
      kao('d', [10, 10], {}, 'uncertain'),
      kao('e', [5, 50], {}, 'reject'),
    ];
    expect(reviewOrder(ks).map((k) => k.id)).toEqual(['e', 'b', 'd', 'a', 'c']);
    // 元の配列は変えない
    expect(ks.map((k) => k.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('nextUnchecked', () => {
  const ks = [
    kao('a', [0, 0]),
    kao('b', [0, 10], { provenance: 'fixed' }),
    kao('c', [0, 20], { provenance: 'imported' }),
    kao('d', [0, 30], { provenance: 'rejected' }),
  ];

  it('確かめ済みを飛ばして次へ、末尾から先頭へ回る', () => {
    expect(nextUnchecked(ks, 'a')?.id).toBe('c');
    expect(nextUnchecked(ks, 'c')?.id).toBe('a');
    expect(nextUnchecked(ks, 'b')?.id).toBe('c');
  });

  it('前へ送る', () => {
    expect(nextUnchecked(ks, 'c', -1)?.id).toBe('a');
    expect(nextUnchecked(ks, 'a', -1)?.id).toBe('c');
  });

  it('何も選んでいなければ先頭 (前へなら末尾) の未確認', () => {
    expect(nextUnchecked(ks, null)?.id).toBe('a');
    expect(nextUnchecked(ks, null, -1)?.id).toBe('c');
  });

  it('今の枠は状態に関わらず選ばない — 確定の直後に呼ぶため', () => {
    const one = [kao('a', [0, 0]), kao('b', [0, 10], { provenance: 'fixed' })];
    expect(nextUnchecked(one, 'a')).toBeNull();
  });

  it('未確認が無ければ null', () => {
    expect(nextUnchecked([kao('a', [0, 0], { provenance: 'fixed' })], null)).toBeNull();
    expect(nextUnchecked([], null)).toBeNull();
  });
});
