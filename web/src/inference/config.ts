/**
 * モデル配信元の設定。
 *
 * kuzushiji-web の config.ts を土台にしつつ、スタジオ向けに
 *  - モデル識別子 (version) を canvases.detector に記録できるようにした
 *  - 花押検出モデルの差し替え口 (KAO_DETECTORS) を用意した
 * の 2 点を足してある。
 *
 * モデルは公開 CDN から fetch し IndexedDB にキャッシュする。初回のみ DL、
 * 2 回目以降は通信なしで起動。**配信元は直書きせず env で差し替えられる**
 * (`NEXT_PUBLIC_MODEL_URL_TEMPLATE`。既定は Hugging Face)。
 */

/** onnx は URL をキーに IndexedDB キャッシュ。差し替え時は版数を上げると ?v= が変わり、
 *  ブラウザが自動で新モデルを取り直す (「キャッシュ削除」不要)。 */
const KOMONJO_VERSION = 'e73-dyn-20260610';
const METOM_FT_VERSION = 'ft-20260610';
const withV = (url: string, v: string) => `${url}${url.includes('?') ? '&' : '?'}v=${v}`;

/**
 * モデルの配信元。**直書きしない** — 自前のモデルや自分の配信元を使う人が
 * 書き換えられるように、URL の組み立て方ごと env に出してある。
 *
 * `{repo}` と `{file}` を差し替える雛形で与える。既定は Hugging Face:
 *
 *   NEXT_PUBLIC_MODEL_URL_TEMPLATE=https://huggingface.co/<自分の名前>/{repo}/resolve/main/{file}
 *   NEXT_PUBLIC_MODEL_URL_TEMPLATE=https://models.example.org/{repo}/{file}   ← R2 等の平坦な置き方
 *
 * 基点 URL ではなく雛形にしたのは、HF の `/resolve/main/` が配信元によって
 * 無かったり別の形だったりするため。基点だけ差し替えられる形にすると、
 * HF 互換のレイアウトを持つ配信元しか使えない。
 *
 * **ブラウザで使う値なのでビルド時に焼き込まれる** (`NEXT_PUBLIC_*`)。
 * wrangler の実行時 vars では届かないので、`.env.production` に置くこと。
 */
const MODEL_URL_TEMPLATE =
  process.env.NEXT_PUBLIC_MODEL_URL_TEMPLATE ||
  'https://huggingface.co/nakamura196/{repo}/resolve/main/{file}';

const modelUrl = (repo: string, file: string) =>
  MODEL_URL_TEMPLATE.replaceAll('{repo}', repo).replaceAll('{file}', file);


// =============================================================================
// モデル登録簿 (model registry)
// =============================================================================
//
// **モデルを足す = 下の MODEL_REGISTRY に 1 件足す (+ モデルファイルを配信元に置く)。**
// 画面 (エディタの選択肢・プロジェクト設定・API の検証) はすべてここから作られる。
// 新しい `runtime` (= 新しいアーキテクチャ用のアダプタ) が要るときだけコードを足す。
//
//   id         … 画面・API・プロジェクト設定で使う識別子 (一度決めたら変えない)
//   labelKey   … 画面に出す名前の翻訳キー (messages の ja / en 両方に足す)
//   version    … canvases.detector に記録する識別子。モデルを差し替えたら変える (由来の追跡用)
//   produces   … 出力する層。'char' 文字 / 'region' 領域 (花押・顔など) / 'note' 自由注記 (行 OCR など)
//   role       … 'detector' 検出 (+ 内蔵の認識)、'recognizer' 単字認識、'helper' 他の登録の部品
//   runtime    … 動かすアダプタ: yolo-v8 / yolo-v5 (ort-yolo.ts, kao.ts)、rtmdet (rtmdet.ts)、
//                metom (metom.ts)、koten-ocr (koten-ocr/)
//   files      … 役割 → URL。ONNX は URL をキーに IndexedDB へ保存する。差し替え時は ?v= で版数を付ける
//   defaults   … 検証済みのしきい値・入力サイズ (モデルごとに違う)
//
// パイプライン = 検出の登録 1 件 + (要れば) 認識の登録 1 件。koten-ocr のように行の検出と
// 行の認識が一体のものは、1 件の中に files を 2 つ持つ。
// ブラウザで動かすモデルだけがここに載る。

export type ModelRuntime = 'yolo-v8' | 'yolo-v5' | 'rtmdet' | 'metom' | 'koten-ocr';
export type ModelProduces = 'char' | 'region' | 'note';
export type ModelRole = 'detector' | 'recognizer' | 'helper';

export interface ModelDefaults {
  /** 入力の一辺。ONNX 側で H/W が固定されているモデルは必ず指定する。 */
  imgsz?: number;
  /** 信頼度のしきい値。省略時は呼び出し側の既定値。 */
  conf?: number;
  /** NMS の IoU しきい値。 */
  iou?: number;
}

export interface ModelEntry {
  id: string;
  labelKey: string;
  version: string;
  produces: ModelProduces;
  role: ModelRole;
  runtime: ModelRuntime;
  files: Record<string, string>;
  defaults: ModelDefaults;
}

export const MODEL_REGISTRY: readonly ModelEntry[] = [
  // --- 文字検出 (YOLOv11x, images[b,3,H,W] → output0[b,5,N]) ---
  {
    id: 'komonjo',
    labelKey: 'detector.komonjo',
    version: `yolov11x-komonjo-char@${KOMONJO_VERSION}`,
    produces: 'char',
    role: 'detector',
    runtime: 'yolo-v8',
    files: { model: withV(modelUrl('yolov11x-komonjo-char', 'best.onnx'), KOMONJO_VERSION) },
    defaults: {},
  },
  {
    id: 'codh',
    labelKey: 'detector.codh',
    version: 'yolov11x-codh-char',
    produces: 'char',
    role: 'detector',
    runtime: 'yolo-v8',
    files: { model: modelUrl('yolov11x-codh-char', 'best.onnx') },
    defaults: {},
  },

  // --- 単字認識 (Metom ViT, pixel_values[b,3,128,128] → logits[b,V]) ---
  {
    id: 'ft',
    labelKey: 'recognizer.ft',
    version: `metom-komonjo@${METOM_FT_VERSION}`,
    produces: 'char',
    role: 'recognizer',
    runtime: 'metom',
    files: {
      model: withV(modelUrl('metom-komonjo-onnx', 'metom.onnx'), METOM_FT_VERSION),
      labels: modelUrl('metom-komonjo-onnx', 'metom-labels.json'),
    },
    defaults: {},
  },
  {
    id: 'base',
    labelKey: 'recognizer.base',
    version: 'metom-base',
    produces: 'char',
    role: 'recognizer',
    runtime: 'metom',
    files: {
      model: modelUrl('metom-onnx', 'metom.onnx'),
      labels: modelUrl('metom-onnx', 'metom-labels.json'),
    },
    defaults: {},
  },

  // --- 花押/物体検出 (kaos 層) ---------------------------------------------
  //
  // kaos 層は「矩形 + 自由文字列の属性」という汎用の形をしていて (docs/USAGE.md §0)、
  // 花押専用ではない。他機関が別タスク (顔検出等) で注記スタジオを使うときは、
  // ブラウザ内『自動で探す』ボタンが呼ぶモデルを差し替えられるようにしてある。
  //
  //   花押 (既定):     YOLOv5x を史料編纂所「花押データベース」で学習。v5 レイアウト、
  //                    入力 1024 固定。既知の系統的な誤検出が 2 つある (モデルカード参照):
  //                    草名 = 自筆の草書署名、影字 = 紙背からの裏写り。どちらも `rejected`
  //                    として残すことが再学習のハードネガティブになる。
  //   顔 (kaokore):    YOLO11x を「顔コレ」(中世絵巻・絵本の顔画像) でファインチューン。
  //                    v8 レイアウト、入力 1280 固定 (docs/usability/2026-09-face-dataset.md
  //                    で Python + onnxruntime によるオフライン一括投入を先に検証済み)。
  //
  // **切り替えは env ではなくエディタの選択 UI (settings.kaoDetectorId) と
  // プロジェクト設定 (project.detectors.region)。** 1 つのデプロイの上に「花押プロジェクト」と
  // 「顔プロジェクト」が同時に載る運用 (本番の実際の構成) を想定すると、ビルド時 env で
  // 1 つに固定する方式は一方のプロジェクトの検出を壊してしまうため使えない。
  // 選んだ結果は `canvases.detector` に `version` が記録され、由来が追える。
  {
    id: 'kao',
    labelKey: 'detector.kao',
    version: 'yolov5-kao',
    produces: 'region',
    role: 'detector',
    runtime: 'yolo-v5',
    files: { model: modelUrl('yolov5-kao', 'best.onnx') },
    defaults: {
      imgsz: 1024,
      conf: 0.5, // 誤検出が多い帯を避けるため高めに置く
      iou: 0.45,
    },
  },
  {
    id: 'face',
    labelKey: 'detector.face',
    version: 'yolov11x-kaokore-face',
    produces: 'region',
    role: 'detector',
    runtime: 'yolo-v8',
    // 顔検出 (YOLOv11x を「顔コレ」でファインチューン, images[1,3,1280,1280] → output0[1,5,33600])。
    // ONNX メタデータで実測済み (2026-09-17): 入力/出力の名前は images / output0、
    // バッチ軸を含め形は完全固定 (文字検出のような dynamic batch ではない)。単一クラス "face"。
    files: { model: modelUrl('yolov11x-kaokore-face', 'best.onnx') },
    defaults: {
      imgsz: 1280,
      // Python 版パイプライン (scripts/face_dataset/make_face_dataset.py) と同じ、
      // face-web (nakamura196/face-web) が検証済みのしきい値。
      conf: 0.25,
      iou: 0.45,
    },
  },

  // --- NDL の行検出 (RTMDet, 約 40MB)。行外ノイズ除去と koten-ocr の行検出に使う部品 ---
  {
    id: 'ndl-line',
    labelKey: 'detector.ndlLine',
    version: 'rtmdet-ndl-line',
    produces: 'note',
    role: 'helper',
    runtime: 'rtmdet',
    files: { model: modelUrl('yolov11x-codh-char', 'rtmdet-line.onnx') },
    defaults: { imgsz: 1024, conf: 0.3 },
  },

  // --- NDL 古典籍 OCR-Lite (行の検出 + 行の認識)。結果は行ごとの自由注記 (タグ OCR) ---
  // 国立国会図書館 NDL古典籍OCR-Lite (CC BY 4.0) を onnxruntime-web に移したもの。
  // 行検出は上の ndl-line と同じファイル (SHA-256 が一致することを確認済み) を使い回す。
  // 認識は PARSeq (入力 [1,3,32,384])、文字表は NDLmoji.yaml の charset_train。
  // 配信元: https://huggingface.co/nakamura196/ndl-koten-ocr-web-models (npm パッケージ
  // @nakamura196/ndl-koten-ocr-web 1.0.7 の models/ をそのまま置いたもの)。
  {
    id: 'koten-ocr',
    labelKey: 'detector.kotenOcr',
    version: 'ndl-koten-ocr-lite@web-1.0.7',
    produces: 'note',
    role: 'detector',
    runtime: 'koten-ocr',
    files: {
      layout: modelUrl('yolov11x-codh-char', 'rtmdet-line.onnx'),
      recognizer: modelUrl('ndl-koten-ocr-web-models', 'parseq-ndl-32x384-tiny-10.onnx'),
      charset: modelUrl('ndl-koten-ocr-web-models', 'NDLmoji.yaml'),
    },
    defaults: { conf: 0.3, iou: 0.4 },
  },
];

export function modelOf(id: string): ModelEntry | undefined {
  return MODEL_REGISTRY.find((m) => m.id === id);
}

/** 層ごとの選べる検出モデル (登録順)。エディタの「自動で探す」とプロジェクト設定の選択肢の元。 */
export function detectorsFor(layer: ModelProduces): ModelEntry[] {
  return MODEL_REGISTRY.filter((m) => m.role === 'detector' && m.produces === layer);
}

/** NDL の行検出モデルの URL。 */
export const DEFAULT_LINE_MODEL_URL = MODEL_REGISTRY.find((m) => m.id === 'ndl-line')!.files.model;

/**
 * ONNX 出力のレイアウト。系統によって並びが違うので、後処理を分岐するのに使う。
 *  - v8: [batch, 5, N]  チャネル優先。(cx, cy, w, h, score)     … YOLOv8/v11 系
 *  - v5: [batch, N, 6]  アンカー優先。(cx, cy, w, h, obj, cls)  … YOLOv5 系
 *        score = obj * cls
 */
export type OutputLayout = 'v8' | 'v5';

// --- 旧 API (登録簿から作る薄い派生ビュー。呼び出し側を変えずに済ませるため残す) -----------

export interface DetectorSpec {
  id: string;
  labelKey: string;
  url: string;
  /** canvases.detector に記録する識別子 */
  version: string;
  /** 省略時は v8 (既存の文字検出モデルはすべて v8 レイアウト) */
  layout?: OutputLayout;
  /**
   * 入力の一辺。ONNX 側で H/W が固定されているモデルは必ず指定する。
   * YOLOv5 は Detect がアンカーグリッドを export 時サイズで焼き込むため 1024 固定。
   */
  imgsz?: number;
  /**
   * conf / NMS iou の既定値。省略時は呼び出し側の既定値 (KAO_CONF/KAO_IOU) を使う。
   * モデルごとに検証済みのしきい値が違う (花押は誤検出が多く 0.5 まで上げているが、
   * kaokore 顔検出は Python 版パイプラインで検証した 0.25 をそのまま使う)。
   */
  conf?: number;
  iou?: number;
}

function toDetectorSpec(m: ModelEntry): DetectorSpec {
  const spec: DetectorSpec = {
    id: m.id,
    labelKey: m.labelKey,
    url: m.files.model,
    version: m.version,
  };
  // 文字検出は layout を持たなかった (呼び出し側の既定 = v8)。領域検出だけ明示する。
  if (m.produces === 'region') spec.layout = m.runtime === 'yolo-v5' ? 'v5' : 'v8';
  if (m.defaults.imgsz !== undefined) spec.imgsz = m.defaults.imgsz;
  if (m.defaults.conf !== undefined) spec.conf = m.defaults.conf;
  if (m.defaults.iou !== undefined) spec.iou = m.defaults.iou;
  return spec;
}

export const DETECTORS: DetectorSpec[] = detectorsFor('char').map(toDetectorSpec);
export const KAO_DETECTORS: DetectorSpec[] = detectorsFor('region').map(toDetectorSpec);

// --- 単字認識 (Metom ViT, pixel_values[b,3,128,128] → logits[b,V]) ---
export interface RecognizerSpec {
  id: string;
  labelKey: string;
  url: string;
  labels: string;
  version: string;
}

export const RECOGNIZERS: RecognizerSpec[] = MODEL_REGISTRY.filter((m) => m.role === 'recognizer').map((m) => ({
  id: m.id,
  labelKey: m.labelKey,
  url: m.files.model,
  labels: m.files.labels,
  version: m.version,
}));

/** モデルが conf/iou を明示していない場合の既定値 (花押の値をそのまま踏襲)。 */
export const KAO_CONF = 0.5;
export const KAO_IOU = 0.45;

export function kaoDetectorOf(id: string): DetectorSpec {
  return KAO_DETECTORS.find((d) => d.id === id) ?? KAO_DETECTORS[0];
}

// --- 既定値と永続化 --------------------------------------------------------

export interface InferenceSettings {
  detectorId: string;
  recognizerId: string;
  /** kaos 層 (花押/物体) の検出に使うモデル。KAO_DETECTORS の id。 */
  kaoDetectorId: string;
  mode: 'auto' | 'baseline' | 'SAHI';
  recognize: boolean;
  filterOutside: boolean;
}

export const DEFAULT_SETTINGS: InferenceSettings = {
  detectorId: 'komonjo',
  recognizerId: 'ft',
  kaoDetectorId: 'kao',
  mode: 'baseline',
  recognize: true,
  filterOutside: true,
};

const LS_KEY = 'shiryo-studio:inference';

export function loadSettings(): InferenceSettings {
  // globalThis で見る: Worker の型 (workers/api) には window が無い。動きは typeof window と同じ。
  if (typeof (globalThis as { window?: unknown }).window === 'undefined') return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<InferenceSettings>) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: InferenceSettings): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export function detectorOf(id: string): DetectorSpec {
  return DETECTORS.find((d) => d.id === id) ?? DETECTORS[0];
}

export function recognizerOf(id: string): RecognizerSpec {
  return RECOGNIZERS.find((r) => r.id === id) ?? RECOGNIZERS[0];
}

// --- 画像プロキシ ----------------------------------------------------------
//
// 画像 URL 方式の最大の落とし穴は CORS。画像サーバが Access-Control-Allow-Origin を
// 返さないと canvas が汚染され、ピクセルを読めない = 推論が一切できない。
// 自前の Cloudflare Worker (workers/img-proxy) を経由して ACAO を付ける。
export const IMAGE_PROXY_BASE: string = (
  process.env.NEXT_PUBLIC_IMAGE_PROXY_BASE ?? ''
).replace(/\/$/, '');

/** 直接取得に失敗した時のフォールバック URL。プロキシ未設定なら null。 */
export function proxiedImageUrl(url: string): string | null {
  if (!IMAGE_PROXY_BASE) return null;
  return `${IMAGE_PROXY_BASE}/?url=${encodeURIComponent(url)}`;
}
