/**
 * 文字切り出しのオーケストレータ (ブラウザ)。
 * 画像の縮小率 (長辺/1280) で baseline / SAHI を自動選択し、box と読み順を返す。
 * 任意で NDL RTMDet の行検出を重ね、行外ノイズ除去・行構造に忠実な読み順を行う。
 * kuzushiji-segmenter の segment.ts から移植。
 */
import { detectRegion, nms, IMGSZ, type Drawable } from "./ort-yolo";
import { runSahi } from "./sahi";
import { detectLines } from "./rtmdet";
import { readingOrder, readingOrderByLines, centerInAnyLine } from "./reading-order";
import type { Box, LineBox, Method, Mode, SegmentResult } from "./types";

const DOWNSCALE_THRESHOLD = 2.0;

export function decideMethod(w: number, h: number): { method: Method; downscale: number } {
  const downscale = Math.max(w, h) / IMGSZ;
  return { method: downscale > DOWNSCALE_THRESHOLD ? "SAHI" : "baseline", downscale };
}

export interface SegmentOptions {
  mode?: Mode;
  /** 行 bbox を検出して結果に含める (表示用) */
  showLines?: boolean;
  /** 行領域外の文字検出を除外する (定規・色見本ノイズ対策) */
  filterOutside?: boolean;
  onTile?: (done: number, total: number) => void;
  /** これから調べる範囲 [x1,y1,x2,y2]。経過の表示で「いま見ている場所」を出すのに使う。 */
  onTileStart?: (tiles: [number, number, number, number][]) => void;
  /** 行の検出を始める直前に呼ぶ */
  onLinesStart?: () => void;
  /** SAHI 実行中、タイルバッチごとの暫定 box (NMS 前) を通知する */
  onTileBoxes?: (boxes: Box[]) => void;
}

export async function segment(
  src: Drawable, width: number, height: number, opts: SegmentOptions = {},
): Promise<SegmentResult> {
  const { mode = "auto", showLines = false, filterOutside = false } = opts;
  const W = width;
  const H = height;
  const { method: autoMethod, downscale } = decideMethod(W, H);

  let method: Method;
  let methodSelection: SegmentResult["methodSelection"];
  if (mode === "baseline" || mode === "SAHI") {
    method = mode;
    methodSelection = "手動選択";
  } else {
    method = autoMethod;
    methodSelection = "自動判定";
  }

  // 文字検出
  let boxes: Box[];
  if (method === "SAHI") {
    boxes = await runSahi(src, W, H, {
      conf: 0.3,
      onTile: opts.onTile,
      onTileStart: opts.onTileStart,
      onTileBoxes: opts.onTileBoxes,
    });
  } else {
    opts.onTile?.(0, 1);
    opts.onTileStart?.([[0, 0, W, H]]);
    const raw = await detectRegion(src, 0, 0, W, H, { conf: 0.25 });
    boxes = nms(raw, 0.45);
    opts.onTile?.(1, 1);
  }
  boxes = boxes.map((b) => ({
    xyxy: b.xyxy.map((v) => Math.round(v * 100) / 100) as Box["xyxy"],
    conf: Math.round(b.conf * 10000) / 10000,
  }));

  // 行検出 (表示 or フィルタのどちらかが有効なら実行)
  let lineBoxes: LineBox[] = [];
  if (showLines || filterOutside) {
    opts.onLinesStart?.();
    lineBoxes = await detectLines(src, W, H, 0.3);
  }

  // 行領域外の文字を除外
  let nExcluded = 0;
  if (filterOutside && lineBoxes.length > 0) {
    const before = boxes.length;
    boxes = boxes.filter((b) => centerInAnyLine(b.xyxy, lineBoxes));
    nExcluded = before - boxes.length;
  }

  // 読み順: 行 bbox があれば列構造に忠実に、無ければ列推定
  const order = lineBoxes.length > 0
    ? readingOrderByLines(boxes, lineBoxes)
    : readingOrder(boxes);

  return {
    imageSize: { width: W, height: H },
    downscaleRatio: Math.round(downscale * 1000) / 1000,
    method,
    methodSelection,
    autoRecommended: autoMethod,
    nChars: boxes.length,
    boxes,
    readingOrder: order,
    lineBoxes,
    nLines: lineBoxes.length,
    nExcluded,
  };
}
