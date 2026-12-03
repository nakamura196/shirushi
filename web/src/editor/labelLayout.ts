/**
 * 枠の名前 (種類名・却下理由) を、互いに重ならない位置に置く。
 *
 * 名前は枠の左上の外に出すのが基本。ところが建築写真では、ミナレットの枠と
 * その上端のムカルナスの枠のように、**左上が同じ所に来る枠**がよくある。
 * 同じ位置に描くと「minaret」と「muqarnas」が重なって「minaretas」と読めた
 * (2026-09-29)。先に置いた名前とぶつかるなら、別の候補の位置へずらす。
 *
 * 見えている範囲 (`view`) を渡すと、名前をその内側に寄せる。2 画面の拡大側では
 * 枠の左端が画面の外にはみ出していることが多く、左上に置いた名前の頭が切れて
 * 「ミナレット」が「ナレット」と読めた (2026-09-29)。
 *
 * 座標は画像の画素。文字の幅は字数からの見積もり (実測すると描画のたびに DOM を読むことになる)。
 */

import type { BBox } from '@/storage/types';

export interface LabelInput {
  id: string;
  b: BBox;
  text: string;
}

/** 文字の左端 x と、ベースライン y (SVG の text に渡す値)。 */
export interface LabelPos {
  x: number;
  y: number;
}

/** 枠に添える文字の、画面での最小と最大 (px)。 */
export const LABEL_MIN_PX = 13;
export const LABEL_MAX_PX = 40;

/**
 * 枠に添える文字の、画面での大きさ (px)。
 *
 * 13px 固定だと、画像を拡大しても文字だけ小さいままで読みにくかった (2026-11-09 利用者の指摘)。
 * 画面に映る枠の大きさ (そのコマの中央値) の半分にして、拡大に連動させる。
 * 枠が画面で小さいとき (縮小表示) は最小値に留まる。
 * 1 枠ごとに変えると大きさが揃わず読みにくいので、コマで 1 つの値にする。
 *
 * @param boxSize 枠の大きさの基準 (画像の画素)
 * @param scale   表示倍率 (画面 px / 画像の画素)
 */
export function labelScreenSize(boxSize: number, scale: number): number {
  return Math.min(LABEL_MAX_PX, Math.max(LABEL_MIN_PX, (boxSize * scale) / 2));
}

/** 字の幅の見積もり。全角 (CJK など) は 1 字 = 字の大きさ、半角は約 0.6。 */
export function textWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.62;
  return w * fontSize;
}

type Rect = [number, number, number, number];
const hits = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * @param gap 枠の線と文字のすき間 (画素)
 * @param view 見えている範囲 [x0, y0, x1, y1] (画像の画素)。省略すると寄せない
 */
export function layoutLabels(
  items: LabelInput[],
  fontSize: number,
  gap: number,
  view?: readonly [number, number, number, number],
): Map<string, LabelPos> {
  const out = new Map<string, LabelPos>();
  const placed: Rect[] = [];
  // 上の枠から順に置く。並びを固定しておくと、枠を選ぶたびに名前が跳ねない。
  const order = [...items].sort((p, q) => p.b[1] - q.b[1] || p.b[0] - q.b[0] || (p.id < q.id ? -1 : 1));
  for (const it of order) {
    const w = textWidth(it.text, fontSize);
    const [x0, y0, x1] = it.b;
    const above = y0 - gap;
    const inside = y0 + fontSize + gap;
    const rawCandidates: LabelPos[] = [
      { x: x0, y: above }, // 左上の外 (従来の位置)
      { x: x1 - w, y: above }, // 右上の外
      { x: x0 + gap, y: inside }, // 枠の中の左上
      { x: x1 - w - gap, y: inside }, // 枠の中の右上
      // どれも塞がっていれば、左上の外から 1 行ずつ上へ積む
      ...[1, 2, 3, 4].map((n) => ({ x: x0, y: above - n * (fontSize + gap) })),
    ];
    const rectOf = (p: LabelPos): Rect => [p.x, p.y - fontSize, p.x + w, p.y + gap];
    // 画面の外に出る候補は内側へ寄せる。名前が画面より長いときは頭を見せる (左端に揃える)。
    const clamp = (p: LabelPos): LabelPos =>
      view
        ? {
            x: Math.max(view[0], Math.min(p.x, view[2] - w)),
            y: Math.max(view[1] + fontSize, Math.min(p.y, view[3] - gap)),
          }
        : p;
    const candidates = rawCandidates.map(clamp);
    const pos = candidates.find((p) => !placed.some((r) => hits(r, rectOf(p)))) ?? candidates[0];
    placed.push(rectOf(pos));
    out.set(it.id, pos);
  }
  return out;
}
