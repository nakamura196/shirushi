/**
 * NDL古典籍OCR-Lite の行/レイアウト検出 (RTMDet) を onnxruntime-web で実行。
 * kuzushiji-segmenter の rtmdet.ts (onnxruntime-node 版) を OffscreenCanvas + ort-web へ移植。
 *
 * ONNX 仕様:
 *   input  input  [1, 3, 1024, 1024] float32
 *   output dets   [1, N, 5]          = (x1, y1, x2, y2, score)  ※NMS はモデル内蔵
 *   output labels [1, N]             int64 (class id)
 *
 * 前処理: 正方形に黒パディング(左上寄せ) → 1024 へ resize → RGB→BGR →
 *         (px - mean) / std → CHW。
 * 後処理: score > conf で絞り、box を ÷1024 ×maxWH で元座標へ。各 box を縦に 2% 拡張。
 */
import { getOrt, type Ort } from "./ort";
import type { Drawable } from "./ort-yolo";
import type { LineBox } from "./types";

const INPUT = 1024;
const MEAN = [103.53, 116.28, 123.675]; // BGR
const STD = [57.375, 57.12, 58.395];
const CLASSES = [
  "text_block", "line_main", "line_caption", "line_ad", "line_note",
  "line_note_dummy", "block_fig", "block_ad", "block_pillar", "block_folio",
  "block_rubi", "block_chart", "block_eqn", "block_cfm", "block_eng", "table",
];

let session: Ort.InferenceSession | null = null;
export function setLineSession(s: Ort.InferenceSession): void {
  session = s;
}
export function hasLineSession(): boolean {
  return session !== null;
}

let cv: OffscreenCanvas | null = null;
function canvas(): OffscreenCanvas {
  if (!cv) cv = new OffscreenCanvas(INPUT, INPUT);
  return cv;
}

function preprocess(src: Drawable, W: number, H: number) {
  const maxWH = Math.max(W, H);
  const scale = INPUT / maxWH;
  const ctx = canvas().getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "rgb(0,0,0)"; // 黒パディング
  ctx.fillRect(0, 0, INPUT, INPUT);
  ctx.drawImage(src, 0, 0, W, H, 0, 0, Math.round(W * scale), Math.round(H * scale));

  const { data } = ctx.getImageData(0, 0, INPUT, INPUT); // RGBA
  const plane = INPUT * INPUT;
  const tensor = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    tensor[i] = (b - MEAN[0]) / STD[0]; // BGR チャネル順
    tensor[plane + i] = (g - MEAN[1]) / STD[1];
    tensor[2 * plane + i] = (r - MEAN[2]) / STD[2];
  }
  return { tensor, maxWH };
}

export async function detectLines(
  src: Drawable, W: number, H: number, conf = 0.3,
): Promise<LineBox[]> {
  if (!session) throw new Error("行検出セッションが未初期化です");
  return detectLinesWith(session, src, W, H, conf);
}

/** 渡されたセッションで行検出する (koten-ocr アダプタが自前のセッションで使う)。 */
export async function detectLinesWith(
  session: Ort.InferenceSession, src: Drawable, W: number, H: number, conf = 0.3,
): Promise<LineBox[]> {
  const { tensor, maxWH } = preprocess(src, W, H);
  const input = new (getOrt().Tensor)("float32", tensor, [1, 3, INPUT, INPUT]);
  const result = await session.run({ [session.inputNames[0]]: input });

  const dets = result["dets"] ?? result[session.outputNames[0]];
  const labels = result["labels"] ?? result[session.outputNames[1]];
  const d = dets.data as Float32Array;
  const n = dets.dims[1] as number; // [1, N, 5]
  const lab = labels.data as BigInt64Array | Int32Array;

  const out: LineBox[] = [];
  for (let i = 0; i < n; i++) {
    const score = d[i * 5 + 4];
    if (score <= conf) continue;
    const x1 = (d[i * 5] / INPUT) * maxWH;
    const y1 = (d[i * 5 + 1] / INPUT) * maxWH;
    const x2 = (d[i * 5 + 2] / INPUT) * maxWH;
    const y2 = (d[i * 5 + 3] / INPUT) * maxWH;
    const dh = (y2 - y1) * 0.02; // 縦 2% 拡張
    const classId = Number(lab[i]);
    out.push({
      xyxy: [x1, y1 - dh, x2, y2 + dh],
      conf: Math.round(score * 10000) / 10000,
      classId,
      className: CLASSES[classId] ?? `class_${classId}`,
    });
  }
  return out;
}
