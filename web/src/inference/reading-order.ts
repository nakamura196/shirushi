/**
 * 文字 box を縦の列にグループ化し、読み順 (右列→左列・列内 上→下) を返す。
 * kuzushiji-segmenter (Next.js 版) の reading-order.ts から移植。
 * 戻り値は元 boxes 配列への index。
 */
import type { Box, LineBox } from "./types";

const cx = (b: Box) => (b.xyxy[0] + b.xyxy[2]) / 2;
const cy = (b: Box) => (b.xyxy[1] + b.xyxy[3]) / 2;

/** 文字 box の中心が、いずれかの行 bbox (半文字分の余裕) に入るか。 */
export function centerInAnyLine(box: Box["xyxy"], lines: LineBox[]): boolean {
  const bx = (box[0] + box[2]) / 2;
  const by = (box[1] + box[3]) / 2;
  for (const l of lines) {
    const [lx1, ly1, lx2, ly2] = l.xyxy;
    const tol = Math.min(lx2 - lx1, ly2 - ly1) * 0.5; // 行の短辺 ≒ 文字サイズの半分
    if (lx1 - tol <= bx && bx <= lx2 + tol && ly1 - tol <= by && by <= ly2 + tol) {
      return true;
    }
  }
  return false;
}

/**
 * 行 bbox を使って文字を列に割当て、読み順 (行を右→左、列内 上→下) で index を返す。
 * 行に含まれない文字は中心が最も近い行へ。
 */
export function readingOrderByLines(boxes: Box[], lines: LineBox[]): number[] {
  if (boxes.length === 0) return [];
  if (lines.length === 0) return readingOrder(boxes);

  const linesSorted = [...lines].sort(
    (a, b) => (b.xyxy[0] + b.xyxy[2]) / 2 - (a.xyxy[0] + a.xyxy[2]) / 2,
  );
  const groups: number[][] = linesSorted.map(() => []);

  boxes.forEach((b, i) => {
    const bx = cx(b);
    const by = cy(b);
    let hit = -1;
    let near = 0;
    let nearD = Infinity;
    for (let li = 0; li < linesSorted.length; li++) {
      const [lx1, ly1, lx2, ly2] = linesSorted[li].xyxy;
      if (lx1 <= bx && bx <= lx2 && ly1 <= by && by <= ly2) {
        hit = li;
        break;
      }
      const ccx = (lx1 + lx2) / 2;
      const ccy = (ly1 + ly2) / 2;
      const dd = (bx - ccx) ** 2 + (by - ccy) ** 2;
      if (dd < nearD) {
        nearD = dd;
        near = li;
      }
    }
    groups[hit >= 0 ? hit : near].push(i);
  });

  for (const g of groups) g.sort((a, b) => cy(boxes[a]) - cy(boxes[b])); // 列内 上→下
  return groups.flat();
}

export function readingOrder(boxes: Box[]): number[] {
  if (boxes.length === 0) return [];

  const widths = boxes.map((b) => b.xyxy[2] - b.xyxy[0]).sort((a, b) => a - b);
  const medW = widths[Math.floor(widths.length / 2)] || 1;

  // 右から左へ index を並べる
  const idx = boxes.map((_, i) => i).sort((a, b) => cx(boxes[b]) - cx(boxes[a]));

  const columns: number[][] = [];
  let cur: number[] = [idx[0]];
  for (let k = 1; k < idx.length; k++) {
    const i = idx[k];
    const colMean = cur.reduce((s, j) => s + cx(boxes[j]), 0) / cur.length;
    if (Math.abs(cx(boxes[i]) - colMean) > medW * 1.3) {
      columns.push(cur);
      cur = [i];
    } else {
      cur.push(i);
    }
  }
  columns.push(cur);

  for (const c of columns) c.sort((a, b) => cy(boxes[a]) - cy(boxes[b])); // 列内 上→下
  return columns.flat();
}

/**
 * 読み順を、0〜n-1 を 1 回ずつ含む並びにして返す。
 * 読み順に抜けや範囲外があっても、認識しない枠が出ないようにする。
 */
export function readingSequence(order: number[], n: number): number[] {
  const seen = new Set<number>();
  const seq: number[] = [];
  for (const i of order) {
    if (Number.isInteger(i) && i >= 0 && i < n && !seen.has(i)) {
      seen.add(i);
      seq.push(i);
    }
  }
  for (let i = 0; i < n; i++) if (!seen.has(i)) seq.push(i);
  return seq;
}

/** seq の順に得た結果を、元の枠の順に戻す。まだ結果の無い枠は null。 */
export function toBoxOrder<T>(items: readonly T[], seq: readonly number[], n: number): (T | null)[] {
  const out = new Array<T | null>(n).fill(null);
  items.forEach((item, k) => {
    out[seq[k]] = item;
  });
  return out;
}
