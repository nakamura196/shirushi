/**
 * 推論ワーカ。重い処理 (モデル DL / ONNX 推論 / SAHI タイル) をここで実行し、
 * UI スレッドをブロックしない。
 *  - init    : ort 環境設定 → 文字モデル取得 (IndexedDB or fetch) → セッション生成
 *  - segment : ImageBitmap を受け取り segment() を実行して結果を返す
 *              (行検出が要求されたら RTMDet モデルを遅延ロード)
 */
import { loadOrt } from "../ort";
import { loadModelBuffer } from "../model-cache";
import { setSession } from "../ort-yolo";
import { setLineSession, hasLineSession } from "../rtmdet";
import { setRecognizerSession, setLabels, hasRecognizer, recognize, clearRecognizer } from "../metom";
import { setKaoSession, hasKaoSession, clearKaoSession, detectKao } from "../kao";
import { segment } from "../segment";
import { readingSequence, toBoxOrder } from "../reading-order";
import type { FromWorker, ToWorker } from "./protocol";
import type { OutputLayout } from "../config";

const post = (msg: FromWorker, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(msg, transfer ?? []);

let lineModelUrl = "";
let recognizerUrl = "";
let labelsUrl = "";
let kaoModelUrl = "";
let kaoLayout: OutputLayout = "v5";
let kaoImgsz = 1024;
let initPromise: Promise<void> | null = null;
let linePromise: Promise<void> | null = null;
let recogPromise: Promise<void> | null = null;
let kaoPromise: Promise<void> | null = null;

/**
 * WebGPU を優先し、使えなければ WASM にフォールバックしてセッションを作る。
 * 検出・花押のどちらもこの経路を通る (WASM だけでも動くことが要件)。
 */
async function createSession(model: Uint8Array): Promise<{
  session: Awaited<ReturnType<Awaited<ReturnType<typeof loadOrt>>["InferenceSession"]["create"]>>;
  ep: string;
}> {
  const ort = await loadOrt();
  const hasWebGPU = typeof (self.navigator as unknown as { gpu?: unknown }).gpu !== "undefined";
  if (hasWebGPU) {
    try {
      const session = await ort.InferenceSession.create(model, {
        executionProviders: ["webgpu"],
        graphOptimizationLevel: "all",
      });
      return { session, ep: "webgpu" };
    } catch (e) {
      console.warn("WebGPU 初期化に失敗、WASM にフォールバックします:", e);
    }
  }
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const nt = ort.env.wasm.numThreads ?? 1;
  return { session, ep: `wasm${nt > 1 ? ` (${nt} threads)` : ""}` };
}

/** 検出モデルを (再)ロードしてセッションを差し替える。プロファイル切替でも使う。 */
async function loadDetect(modelUrl: string): Promise<void> {
  const buf = await loadModelBuffer(modelUrl, (p) =>
    post({ type: "download", loaded: p.loaded, total: p.total, cached: p.cached }),
  );
  const { session, ep } = await createSession(new Uint8Array(buf));
  setSession(session);
  post({ type: "ready", ep });
}

async function init(
  modelUrl: string,
  lineUrl: string,
  recogUrl: string,
  labelUrl: string,
  kaoUrl: string,
  kaoUrlLayout: OutputLayout,
  kaoUrlImgsz: number,
): Promise<void> {
  lineModelUrl = lineUrl;
  recognizerUrl = recogUrl;
  labelsUrl = labelUrl;
  kaoModelUrl = kaoUrl;
  kaoLayout = kaoUrlLayout;
  kaoImgsz = kaoUrlImgsz;
  // onnxruntime-web を CDN から実行時ロード (wasm も CDN から)
  const ort = await loadOrt();
  // SharedArrayBuffer (cross-origin isolated) ならマルチスレッド WASM を使う
  const isolated = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated;
  const cores = self.navigator?.hardwareConcurrency ?? 4;
  ort.env.wasm.numThreads = isolated ? Math.min(4, Math.max(1, cores - 1)) : 1;
  ort.env.wasm.simd = true;
  await loadDetect(modelUrl);
}

/**
 * 行検出 (RTMDet) モデルを遅延ロードする。NMS 内蔵で WebGPU 未対応 op を含むため
 * WASM EP で実行する (元の Python 版も CPU・最適化無効で出力一致を取っていた)。
 */
async function ensureLineSession(): Promise<void> {
  if (hasLineSession()) return;
  if (!linePromise) {
    linePromise = (async () => {
      const ort = await loadOrt();
      const buf = await loadModelBuffer(lineModelUrl, (p) =>
        post({ type: "lineDownload", loaded: p.loaded, total: p.total, cached: p.cached }),
      );
      const session = await ort.InferenceSession.create(new Uint8Array(buf), {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "disabled",
      });
      setLineSession(session);
      post({ type: "lineReady" });
    })();
  }
  return linePromise;
}

/**
 * Metom 単字認識器を遅延ロードする。WebGPU があれば使い、無ければ WASM。
 * ラベル表 (id->文字) は JSON で別途 fetch する。
 */
async function ensureRecognizer(): Promise<void> {
  if (hasRecognizer()) return;
  if (!recogPromise) {
    recogPromise = (async () => {
      const ort = await loadOrt();
      const [buf, labelsRes] = await Promise.all([
        loadModelBuffer(recognizerUrl, (p) =>
          post({ type: "recogDownload", loaded: p.loaded, total: p.total, cached: p.cached }),
        ),
        fetch(labelsUrl, { mode: "cors", credentials: "omit" }),
      ]);
      if (!labelsRes.ok) throw new Error(`ラベル取得に失敗: HTTP ${labelsRes.status}`);
      setLabels((await labelsRes.json()) as string[]);
      const model = new Uint8Array(buf);
      const hasWebGPU = typeof (self.navigator as unknown as { gpu?: unknown }).gpu !== "undefined";
      let session: Awaited<ReturnType<typeof ort.InferenceSession.create>> | null = null;
      if (hasWebGPU) {
        try {
          session = await ort.InferenceSession.create(model, {
            executionProviders: ["webgpu"],
            graphOptimizationLevel: "all",
          });
        } catch {
          session = null;
        }
      }
      if (!session) {
        session = await ort.InferenceSession.create(model, {
          executionProviders: ["wasm"],
          graphOptimizationLevel: "all",
        });
      }
      setRecognizerSession(session);
      post({ type: "recogReady" });
    })();
  }
  return recogPromise;
}

/**
 * 花押検出モデルを遅延ロードする。文字検出とは別セッションで持ち、
 * 片方を使ってももう片方を読み直さなくて済むようにする。
 */
async function ensureKaoSession(): Promise<void> {
  if (hasKaoSession()) return;
  if (!kaoModelUrl) throw new Error("花押検出モデルが設定されていません");
  if (!kaoPromise) {
    kaoPromise = (async () => {
      const buf = await loadModelBuffer(kaoModelUrl, (p) =>
        post({ type: "kaoDownload", loaded: p.loaded, total: p.total, cached: p.cached }),
      );
      const { session } = await createSession(new Uint8Array(buf));
      setKaoSession(session);
      post({ type: "kaoReady" });
    })();
    // 失敗したら次回もう一度試せるように promise を捨てる
    kaoPromise.catch(() => {
      kaoPromise = null;
    });
  }
  return kaoPromise;
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    if (msg.type === "init") {
      if (!initPromise)
        initPromise = init(
          msg.modelUrl, msg.lineModelUrl, msg.recognizerUrl, msg.labelsUrl, msg.kaoModelUrl,
          msg.kaoLayout, msg.kaoImgsz,
        );
      await initPromise;
      return;
    }
    if (msg.type === "detectKao") {
      if (!initPromise) throw new Error("init より先に detectKao が呼ばれました");
      await initPromise;
      await ensureKaoSession();
      const boxes = await detectKao(msg.bitmap, msg.bitmap.width, msg.bitmap.height, {
        conf: msg.conf,
        iou: msg.iou,
        layout: kaoLayout,
        imgsz: kaoImgsz,
      });
      msg.bitmap.close();
      post({ type: "kaoDetected", reqId: msg.reqId, boxes });
      return;
    }
    if (msg.type === "setDetect") {
      await initPromise; // ort 環境は init 済みである前提
      await loadDetect(msg.modelUrl); // 検出モデルを差し替え (キャッシュ済みなら即時)
      return;
    }
    if (msg.type === "setRecognizer") {
      recognizerUrl = msg.recognizerUrl;
      labelsUrl = msg.labelsUrl;
      clearRecognizer(); // 次回 ensureRecognizer で新モデルを読み直す
      recogPromise = null;
      return;
    }
    if (msg.type === "setKaoDetector") {
      kaoModelUrl = msg.modelUrl;
      kaoLayout = msg.layout;
      kaoImgsz = msg.imgsz;
      clearKaoSession(); // 次回 detectKao (ensureKaoSession) で新モデルを読み直す
      kaoPromise = null;
      return;
    }
    if (msg.type === "recognizeBoxes") {
      if (!initPromise) throw new Error("init より先に recognizeBoxes が呼ばれました");
      await initPromise;
      await ensureRecognizer();
      const chars = await recognize(msg.bitmap, msg.boxes);
      msg.bitmap.close();
      post({ type: "recognized", reqId: msg.reqId, chars });
      return;
    }
    if (msg.type === "segment") {
      if (!initPromise) throw new Error("init より先に segment が呼ばれました");
      await initPromise;
      if (msg.showLines || msg.filterOutside) await ensureLineSession();
      if (msg.recognize) await ensureRecognizer();
      const t0 = performance.now();
      const result = await segment(msg.bitmap, msg.bitmap.width, msg.bitmap.height, {
        mode: msg.mode,
        showLines: msg.showLines,
        filterOutside: msg.filterOutside,
        onTile: (done, total) => post({ type: "tiles", done, total }),
        onTileStart: (tiles) => post({ type: "tileStart", tiles }),
        onLinesStart: () => post({ type: "linesStart" }),
        onTileBoxes: (boxes) => post({ type: "tileBoxes", boxes }),
      });
      // 検出が終わった時点で先に box を反映 (オーバーレイ/モンタージュが即出る)
      post({ type: "detected", result, elapsedMs: performance.now() - t0 });

      // Metom 単字認識 (bitmap を閉じる前に crop して分類)。読みはバッチごとに順次反映。
      if (msg.recognize && result.boxes.length > 0) {
        // 読み順に認識する。経過の表示で、右の列の上から順に読み進むように見せるため。
        // 認識の結果は 1 字ごとに独立なので、順番を変えても読みは変わらない。
        const n = result.boxes.length;
        const seq = readingSequence(result.readingOrder, n);
        const preds = await recognize(
          msg.bitmap,
          seq.map((i) => result.boxes[i]),
          (done, total) => post({ type: "recog", done, total }),
          (chars) => post({ type: "chars", chars: toBoxOrder(chars, seq, n), done: chars.length, total: n }),
        );
        result.chars = toBoxOrder(preds, seq, n);
      }
      msg.bitmap.close();
      post({ type: "result", result, elapsedMs: performance.now() - t0 });
      return;
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "推論に失敗しました";
    // reqId 付きの要求で失敗した場合は、待っている呼び出し元を解放できるよう ID を返す
    post({ type: "error", message, reqId: "reqId" in msg ? msg.reqId : undefined });
  }
};
