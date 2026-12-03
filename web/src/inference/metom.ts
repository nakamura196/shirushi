/**
 * Metom 単字くずし字認識 (SakanaAI/Metom, Apache-2.0) の onnxruntime-web 推論。
 *
 * 既存の YOLO 文字切り出し (ort-yolo.ts) が出した box ごとに crop を分類し、
 * 1 文字を当てる。切り出しの「読む」段にあたる。
 *
 * ONNX 仕様 (export_metom_onnx.py):
 *   input  pixel_values [batch, 3, 128, 128] float32
 *   output logits       [batch, num_labels]   (num_labels ≈ 2703)
 *
 * 前処理は HF の ViTImageProcessor に一致させる:
 *   crop を 128×128 へ resize → /255 → CLIP 平均/分散で正規化 → NCHW
 *   ※ YOLO(/255 のみ) や honkoku/RTMDet(ImageNet 正規化) とは別の統計値。混同しないこと。
 */
import { getOrt, type Ort } from "./ort";
import type { Box, CharPred } from "./types";
import type { Drawable } from "./ort-yolo";

const SIZE = 128;
// CLIP (OpenAI) の正規化統計。Metom の preprocessor_config.json に一致。
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
// 1 回の run に詰める crop 数。1 回の推論でバッチ全体を並列処理する (ORT 内部で並列)。
// 大きいほどスループットは上がるが進捗が粗くなる。32 で滑らかさと速度を両立。
const BATCH = 32;

let session: Ort.InferenceSession | null = null;
let labels: string[] = [];

export function setRecognizerSession(s: Ort.InferenceSession): void {
  session = s;
}
export function setLabels(l: string[]): void {
  labels = l;
}
export function hasRecognizer(): boolean {
  return session !== null && labels.length > 0;
}
/** 認識器を切り替える時に呼ぶ。次回 ensureRecognizer で新しいモデルを読み直す。 */
export function clearRecognizer(): void {
  session = null;
  labels = [];
}

// crop → 128×128 への描画に使い回す作業 Canvas。
let workCanvas: OffscreenCanvas | null = null;
function getWorkCtx(): OffscreenCanvasRenderingContext2D {
  if (!workCanvas) workCanvas = new OffscreenCanvas(SIZE, SIZE);
  return workCanvas.getContext("2d", { willReadFrequently: true })!;
}

/** 1 box を 128×128 へ描画し、CLIP 正規化して tensor の b 番目に書き込む。 */
function fillBox(tensor: Float32Array, b: number, src: Drawable, box: Box): void {
  const [x1, y1, x2, y2] = box.xyxy;
  const sw = Math.max(1, x2 - x1);
  const sh = Math.max(1, y2 - y1);
  const ctx = getWorkCtx();
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, x1, y1, sw, sh, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
  const plane = SIZE * SIZE;
  const base = b * 3 * plane;
  for (let i = 0; i < plane; i++) {
    tensor[base + i] = (data[i * 4] / 255 - MEAN[0]) / STD[0];
    tensor[base + plane + i] = (data[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
    tensor[base + 2 * plane + i] = (data[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
  }
}

// 修正 UI の選択肢に出す上位候補の数
const TOPK = 5;

/** logits の 1 行 (length=V) から top-k とそれぞれの softmax 確率を返す。 */
function topkSoftmax(data: Float32Array, offset: number, V: number): CharPred {
  // 値の大きい順に k 件保持 (挿入ソート。k が小さいので十分速い)
  const idx: number[] = [];
  const val: number[] = [];
  for (let v = 0; v < V; v++) {
    const x = data[offset + v];
    if (idx.length === TOPK && x <= val[TOPK - 1]) continue;
    let p = idx.length;
    while (p > 0 && val[p - 1] < x) p--;
    idx.splice(p, 0, v);
    val.splice(p, 0, x);
    if (idx.length > TOPK) {
      idx.pop();
      val.pop();
    }
  }
  const max = val[0];
  let sum = 0;
  for (let v = 0; v < V; v++) sum += Math.exp(data[offset + v] - max);
  const topk = idx.map((v, i) => ({
    label: labels[v] ?? "",
    conf: Math.exp(val[i] - max) / sum,
  }));
  return { label: topk[0].label, conf: topk[0].conf, topk };
}

/**
 * src の各 box を Metom で分類する。boxes と同順に CharPred を返す。
 * onProgress は処理済み crop 数を逐次通知する (大量 box 時の UI 用)。
 */
export async function recognize(
  src: Drawable,
  boxes: Box[],
  onProgress?: (done: number, total: number) => void,
  onPartial?: (charsSoFar: CharPred[]) => void,
): Promise<CharPred[]> {
  if (!session || labels.length === 0) throw new Error("Metom 認識器が未初期化です");
  const ort = getOrt();
  const inName = session.inputNames[0];
  const outName = session.outputNames[0];
  const plane = SIZE * SIZE;
  const out: CharPred[] = [];
  onProgress?.(0, boxes.length); // 開始時に 0/total を出す

  for (let start = 0; start < boxes.length; start += BATCH) {
    const chunk = boxes.slice(start, start + BATCH);
    const tensor = new Float32Array(chunk.length * 3 * plane);
    chunk.forEach((box, i) => fillBox(tensor, i, src, box));
    const input = new ort.Tensor("float32", tensor, [chunk.length, 3, SIZE, SIZE]);
    const result = await session.run({ [inName]: input });
    const logits = result[outName];
    const V = logits.dims[logits.dims.length - 1] as number;
    const d = logits.data as Float32Array;
    for (let i = 0; i < chunk.length; i++) out.push(topkSoftmax(d, i * V, V));
    onProgress?.(Math.min(start + chunk.length, boxes.length), boxes.length);
    onPartial?.(out.slice()); // バッチごとに「ここまでの読み」を通知 → UI に順次反映
  }
  return out;
}
