import { describe, expect, it } from 'vitest';

import { LABEL_MAX_PX, LABEL_MIN_PX, labelScreenSize, layoutLabels, textWidth } from './labelLayout';

describe('labelScreenSize', () => {
  it('全体表示で枠が小さいときは最小のまま', () => {
    expect(labelScreenSize(40, 0.3)).toBe(LABEL_MIN_PX);
  });

  it('拡大すると、画面の枠の半分の大きさになる', () => {
    expect(labelScreenSize(40, 1)).toBe(20);
    expect(labelScreenSize(40, 1.5)).toBe(30);
  });

  it('どれだけ拡大しても最大を超えない', () => {
    expect(labelScreenSize(40, 10)).toBe(LABEL_MAX_PX);
  });
});

describe('layoutLabels', () => {
  it('重ならなければ、従来どおり左上の外に置く', () => {
    const pos = layoutLabels(
      [
        { id: 'a', b: [0, 100, 50, 200], text: 'dome' },
        { id: 'b', b: [500, 100, 550, 200], text: 'column' },
      ],
      13,
      3,
    );
    expect(pos.get('a')).toEqual({ x: 0, y: 97 });
    expect(pos.get('b')).toEqual({ x: 500, y: 97 });
  });

  it('左上が同じ所に来る 2 つの枠 (ミナレットとムカルナス) の名前を重ねない', () => {
    const items = [
      { id: 'minaret', b: [100, 100, 400, 900] as [number, number, number, number], text: 'minaret' },
      { id: 'muqarnas', b: [101, 102, 250, 200] as [number, number, number, number], text: 'muqarnas' },
    ];
    const fs = 13;
    const pos = layoutLabels(items, fs, 3);
    const rect = (id: string) => {
      const p = pos.get(id)!;
      const w = textWidth(items.find((i) => i.id === id)!.text, fs);
      return [p.x, p.y - fs, p.x + w, p.y];
    };
    const [a, b] = [rect('minaret'), rect('muqarnas')];
    const overlap = a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    expect(overlap).toBe(false);
    // 先に置いた方 (上にある方) は元の位置のまま
    expect(pos.get('minaret')).toEqual({ x: 100, y: 97 });
  });

  it('枠が画面の左や上にはみ出していても、名前は見えている範囲に収める', () => {
    const fs = 13;
    const w = textWidth('ミナレット', fs);
    // 枠の左上 (-50, -20) は画面の外。見えている範囲は (0,0)〜(400,300)
    const pos = layoutLabels([{ id: 'm', b: [-50, -20, 120, 280], text: 'ミナレット' }], fs, 3, [0, 0, 400, 300]);
    const p = pos.get('m')!;
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y - fs).toBeGreaterThanOrEqual(0);
    // 右端も同じ。枠が右にはみ出していれば名前は右端で止まる
    const r = layoutLabels([{ id: 'r', b: [390, 50, 600, 200], text: 'ミナレット' }], fs, 3, [0, 0, 400, 300]).get('r')!;
    expect(r.x + w).toBeLessThanOrEqual(400);
  });

  it('見えている範囲を渡さなければ、従来どおり枠の左上に置く', () => {
    expect(layoutLabels([{ id: 'a', b: [-50, 10, 100, 100], text: 'dome' }], 13, 3).get('a')).toEqual({ x: -50, y: 7 });
  });

  it('全角の字は半角より幅を取る', () => {
    expect(textWidth('柱', 10)).toBeGreaterThan(textWidth('a', 10));
  });
});
