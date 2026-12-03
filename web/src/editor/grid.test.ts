/**
 * 方眼の線位置。**画面上で細かくなりすぎたら間引く**のが要点で、
 * これが無いと縮小表示のときに線が潰れて灰色の面になり、かえって見づらい。
 */
import { describe, expect, it } from 'vitest';
import { gridLines } from './CanvasStage';

describe('gridLines', () => {
  it('等倍なら指定の間隔でそのまま引く', () => {
    const g = gridLines(500, 300, 100, 1);
    expect(g.step).toBe(100);
    expect(g.xs).toEqual([100, 200, 300, 400]);
    expect(g.ys).toEqual([100, 200]);
  });

  it('画像の端には引かない（枠と重なって二重に見えるため）', () => {
    const g = gridLines(300, 300, 100, 1);
    expect(g.xs).not.toContain(0);
    expect(g.xs).not.toContain(300);
  });

  it('縮小して画面上で詰まったら間隔を倍にして間引く', () => {
    // 20px 間隔を 0.1 倍で見ると画面上 2px。12px 以上になるまで倍にする → 160px
    const g = gridLines(2000, 2000, 20, 0.1);
    expect(g.step).toBe(160);
    expect(g.step * 0.1).toBeGreaterThanOrEqual(12);
  });

  it('間引いても線の数が現実的に収まる', () => {
    const g = gridLines(4000, 3000, 10, 0.05);
    expect(g.xs.length + g.ys.length).toBeLessThan(100);
  });

  it('間隔 0 でも無限ループしない', () => {
    const g = gridLines(100, 100, 0, 1);
    expect(g.step).toBeGreaterThan(0);
    expect(g.xs.length).toBeLessThan(100);
  });
});
