/**
 * 花押/物体検出 (kaos 層) の onnxruntime-web 推論。
 *
 * `config.ts` の `KAO_DETECTORS` で差し替えられる 2 系統の ONNX レイアウトに対応する:
 *
 *   v5 (既定, nakamura196/yolov5-kao, 花押):
 *     input  images   [batch, 3, 1024, 1024] float32 (RGB, /255 正規化, letterbox)
 *     output output0  [batch, N, 6] = (cx, cy, w, h, obj_conf, cls_conf) × N アンカー
 *     score = obj_conf * cls_conf
 *     H/W が 1024 固定なのは、YOLOv5 の Detect が アンカーグリッドを export 時の
 *     サイズで焼き込むため。
 *
 *   v8 (nakamura196/yolov11x-kaokore-face, 顔):
 *     input  images   [1, 3, 1280, 1280] float32 (同上の前処理。ONNX メタデータで実測済み、
 *                      バッチ軸まで固定で dynamic ではない)
 *     output output0  [1, 5, 33600] = (cx, cy, w, h, score) × N アンカー、単一クラス
 *     文字検出 (`ort-yolo.ts`) と同じチャネル優先レイアウト。
 *
 * どちらの系統でも、花押/顔はコマあたり数個〜十数個で、文字のように小さくもないので
 * タイル分割はせずコマ全体 1 パスで検出する。
 */
import { getOrt, type Ort } from "./ort";
import { letterboxToTensor, nms, type Drawable } from "./ort-yolo";
import type { OutputLayout } from "./config";
import type { Box } from "./types";

/** 花押モデル (v5) の入力一辺の既定値。`imgsz` 省略時のフォールバックにのみ使う。
 *  実際に使う値は呼び出し側が `DetectorSpec.imgsz` (config.ts) を渡す。 */
export const KAO_IMGSZ = 1024;

let session: Ort.InferenceSession | null = null;

export function setKaoSession(s: Ort.InferenceSession): void {
  session = s;
}
export function hasKaoSession(): boolean {
  return session !== null;
}
export function clearKaoSession(): void {
  session = null;
}

/**
 * コマ全体から花押を検出し、box を元画像座標で返す (NMS 済み)。
 * conf は誤検出が多い中低信頼度帯を避けるため、呼び出し側で高めに置くこと。
 */
/** letterbox の逆変換に必要な情報。 */
export interface LetterboxMeta {
  scale: number;
  padLeft: number;
  padTop: number;
}

/** v5 レイアウトの生出力 [1, N, 6] を元画像座標の box に直す (NMS 前)。 */
function decodeV5(
  data: Float32Array,
  dims: readonly number[],
  meta: LetterboxMeta,
  width: number,
  height: number,
  conf: number,
): Box[] {
  const [, n, ch] = dims; // [1, N, 6]
  const { scale, padLeft, padTop } = meta;
  const boxes: Box[] = [];
  for (let i = 0; i < n; i++) {
    const off = i * ch;
    // v5 は objectness と class 確率が別なので掛け合わせる (v11 は score 1 本)
    const score = data[off + 4] * data[off + 5];
    if (score < conf) continue;
    const cx = data[off];
    const cy = data[off + 1];
    const w = data[off + 2];
    const h = data[off + 3];
    // letterbox 座標 → 元画像座標。はみ出しはコマ内にクリップする。
    const x1 = Math.max(0, (cx - w / 2 - padLeft) / scale);
    const y1 = Math.max(0, (cy - h / 2 - padTop) / scale);
    const x2 = Math.min(width, (cx + w / 2 - padLeft) / scale);
    const y2 = Math.min(height, (cy + h / 2 - padTop) / scale);
    if (x2 <= x1 || y2 <= y1) continue;
    boxes.push({ xyxy: [x1, y1, x2, y2], conf: score });
  }
  return boxes;
}

/**
 * v8 レイアウトの生出力 [1, ch, N] (チャネル優先, 単一クラス) を元画像座標の box に直す
 * (NMS 前)。`ort-yolo.ts` の `detectRegion` と同じ並びだが、こちらは花押/物体レイヤー用に
 * v5 と同じくコマ外クリップを行う (Python 版パイプライン `make_face_dataset.py` の
 * `detect()` と同じ扱いに揃えている)。
 */
function decodeV8(
  data: Float32Array,
  dims: readonly number[],
  meta: LetterboxMeta,
  width: number,
  height: number,
  conf: number,
): Box[] {
  const [, ch, n] = dims; // [1, ch, N] — (cx, cy, w, h, score) × N (単一クラス想定)
  const { scale, padLeft, padTop } = meta;
  const scoreOff = (ch - 1) * n; // 最後のチャネルが score
  const boxes: Box[] = [];
  for (let i = 0; i < n; i++) {
    const score = data[scoreOff + i];
    if (score < conf) continue;
    const cx = data[i];
    const cy = data[n + i];
    const w = data[2 * n + i];
    const h = data[3 * n + i];
    const x1 = Math.max(0, (cx - w / 2 - padLeft) / scale);
    const y1 = Math.max(0, (cy - h / 2 - padTop) / scale);
    const x2 = Math.min(width, (cx + w / 2 - padLeft) / scale);
    const y2 = Math.min(height, (cy + h / 2 - padTop) / scale);
    if (x2 <= x1 || y2 <= y1) continue;
    boxes.push({ xyxy: [x1, y1, x2, y2], conf: score });
  }
  return boxes;
}

/**
 * 生出力を元画像座標の box に直す (NMS 前)。`layout` で v5/v8 を切り替える
 * (`DetectorSpec.layout`。省略時は既存の花押モデルに合わせて v5)。
 *
 * 出力レイアウトの取り違えは「動くけれど座標がでたらめ」という形で出て
 * 気づきにくいので、純関数に切り出してテストで固定している。
 */
export function decodeKaoOutput(
  data: Float32Array,
  dims: readonly number[],
  meta: LetterboxMeta,
  width: number,
  height: number,
  conf: number,
  layout: OutputLayout = "v5",
): Box[] {
  return layout === "v8"
    ? decodeV8(data, dims, meta, width, height, conf)
    : decodeV5(data, dims, meta, width, height, conf);
}

export async function detectKao(
  src: Drawable,
  width: number,
  height: number,
  opts: { conf: number; iou: number; layout?: OutputLayout; imgsz?: number },
): Promise<Box[]> {
  if (!session) throw new Error("花押検出セッションが未初期化です");
  const imgsz = opts.imgsz ?? KAO_IMGSZ;
  const layout = opts.layout ?? "v5";

  const { tensor, ...meta } = letterboxToTensor(src, 0, 0, width, height, imgsz);
  const input = new (getOrt().Tensor)("float32", tensor, [1, 3, imgsz, imgsz]);
  const result = await session.run({ [session.inputNames[0]]: input });
  const out = result[session.outputNames[0]];

  const boxes = decodeKaoOutput(
    out.data as Float32Array, out.dims as number[], meta, width, height, opts.conf, layout,
  );
  return nms(boxes, opts.iou);
}
