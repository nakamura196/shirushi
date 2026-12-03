/**
 * 推論ワーカを管理する React フック。
 *
 * kuzushiji-web の useSegmenter を土台に、スタジオ向けに 2 点を変えてある:
 *  - 入力が File ではなく ImageBitmap (画像は URL から取得済みのため)
 *  - recognizeBoxes() を Promise で公開 (エディタで 1 文字だけ読み直す用途)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FromWorker, ToWorker } from "./worker/protocol";
import type { Box, CharPred, Mode, SegmentResult } from "./types";
import {
  DEFAULT_LINE_MODEL_URL,
  KAO_CONF,
  KAO_DETECTORS,
  KAO_IOU,
  detectorOf,
  kaoDetectorOf,
  recognizerOf,
  type InferenceSettings,
} from "./config";

type Xyxy = [number, number, number, number];

export type Phase = "idle" | "downloading" | "initializing" | "ready" | "running" | "error";

export interface InferenceState {
  phase: Phase;
  ep: string | null;
  download: { loaded: number; total: number; cached: boolean } | null;
  lineDownload: { loaded: number; total: number; cached: boolean } | null;
  recogDownload: { loaded: number; total: number; cached: boolean } | null;
  kaoDownload: { loaded: number; total: number; cached: boolean } | null;
  recog: { done: number; total: number } | null;
  tiles: { done: number; total: number } | null;
  interimBoxes: Box[] | null;
  /** いま調べている範囲と、調べ終えた範囲 (画像の座標)。検出が終わると null */
  scan: { active: Xyxy[]; finished: Xyxy[] } | null;
  /** 行を検出している間だけ true */
  findingLines: boolean;
  result: (SegmentResult & { elapsedMs: number }) | null;
  error: string | null;
}

// 最初から "downloading" (enabled のとき)。マウント時の effect がワーカを起こして
// モデルの取得を始めるので、"idle" だと事実と合わない 1 フレームが挟まる
// (effect の中で setState して直すと、その 1 フレームが実際に描かれる)。
const initialState: InferenceState = {
  phase: "downloading",
  ep: null,
  download: null,
  lineDownload: null,
  recogDownload: null,
  kaoDownload: null,
  recog: null,
  tiles: null,
  interimBoxes: null,
  scan: null,
  findingLines: false,
  result: null,
  error: null,
};

/**
 * `enabled` が false の間はワーカを起こさず、モデルも取りに行かない。
 * 文字の層も自動検出も使わないプロジェクト (建築写真の 6 種など) で、
 * 使わない文字検出のモデルを開くたびに取得し「準備中」を出し続けていた (2026-09-28)。
 */
export function useInference(settings: InferenceSettings, enabled = true) {
  const workerRef = useRef<Worker | null>(null);
  const [state, setState] = useState<InferenceState>(() =>
    enabled ? initialState : { ...initialState, phase: "idle" },
  );

  const detector = detectorOf(settings.detectorId);
  const recognizer = recognizerOf(settings.recognizerId);
  const kaoDetector = kaoDetectorOf(settings.kaoDetectorId);
  const sentDetect = useRef(detector.url);
  const sentRecog = useRef(recognizer.url);
  const sentKao = useRef(kaoDetector.id);

  // recognizeBoxes の応答待ち。reqId → resolve/reject。
  const pending = useRef(new Map<number, { resolve: (c: CharPred[]) => void; reject: (e: Error) => void }>());
  // detectKao の応答待ち。reqId 空間は pending と共有する (同じ採番を使う)。
  const kaoPending = useRef(new Map<number, { resolve: (b: Box[]) => void; reject: (e: Error) => void }>());
  const reqSeq = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    // ワーカは scripts/build-worker.mjs が public/workers/ へ事前バンドルしている。
    // `new URL('./x.worker.ts', import.meta.url)` はバンドラ固有の記法で、
    // Next 16 の既定バンドラ (Turbopack) では実行時に
    // `__turbopack_context__.x is not a function` で落ちるため使わない。
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    const worker = new Worker(`${base}/workers/segment.worker.js`, { type: "module" });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const msg = ev.data;
      switch (msg.type) {
        case "download":
          setState((s) => ({
            ...s,
            phase: msg.cached ? "initializing" : "downloading",
            download: { loaded: msg.loaded, total: msg.total, cached: msg.cached },
          }));
          break;
        case "ready":
          setState((s) => ({ ...s, phase: "ready", ep: msg.ep }));
          break;
        case "lineDownload":
          setState((s) => ({
            ...s,
            lineDownload: { loaded: msg.loaded, total: msg.total, cached: msg.cached },
          }));
          break;
        case "lineReady":
          setState((s) => ({ ...s, lineDownload: null }));
          break;
        case "recogDownload":
          setState((s) => ({
            ...s,
            recogDownload: { loaded: msg.loaded, total: msg.total, cached: msg.cached },
          }));
          break;
        case "recogReady":
          setState((s) => ({ ...s, recogDownload: null }));
          break;
        case "kaoDownload":
          setState((s) => ({
            ...s,
            kaoDownload: { loaded: msg.loaded, total: msg.total, cached: msg.cached },
          }));
          break;
        case "kaoReady":
          setState((s) => ({ ...s, kaoDownload: null }));
          break;
        case "kaoDetected": {
          const p = kaoPending.current.get(msg.reqId);
          if (p) {
            kaoPending.current.delete(msg.reqId);
            p.resolve(msg.boxes);
          }
          break;
        }
        case "recog":
          setState((s) => ({ ...s, recog: { done: msg.done, total: msg.total } }));
          break;
        case "tiles":
          setState((s) => ({ ...s, tiles: { done: msg.done, total: msg.total } }));
          break;
        case "tileStart":
          setState((s) => ({
            ...s,
            scan: {
              active: msg.tiles,
              finished: s.scan ? [...s.scan.finished, ...s.scan.active] : [],
            },
          }));
          break;
        case "linesStart":
          setState((s) => ({
            ...s,
            findingLines: true,
            scan: s.scan ? { active: [], finished: [...s.scan.finished, ...s.scan.active] } : null,
          }));
          break;
        case "tileBoxes":
          setState((s) => ({ ...s, interimBoxes: msg.boxes }));
          break;
        case "detected":
          setState((s) => ({
            ...s,
            tiles: null,
            interimBoxes: null,
            scan: null,
            findingLines: false,
            result: { ...msg.result, elapsedMs: msg.elapsedMs },
          }));
          break;
        case "chars":
          setState((s) =>
            s.result
              ? {
                  ...s,
                  recog: { done: msg.done, total: msg.total },
                  result: { ...s.result, chars: msg.chars },
                }
              : s,
          );
          break;
        case "result":
          setState((s) => ({
            ...s,
            phase: "ready",
            tiles: null,
            recog: null,
            interimBoxes: null,
            scan: null,
            findingLines: false,
            result: { ...msg.result, elapsedMs: msg.elapsedMs },
          }));
          break;
        case "recognized": {
          const p = pending.current.get(msg.reqId);
          if (p) {
            pending.current.delete(msg.reqId);
            p.resolve(msg.chars);
          }
          break;
        }
        case "error": {
          // reqId 付きなら待っている呼び出し元だけを解放し、全体の phase は壊さない
          if (msg.reqId !== undefined) {
            const p = pending.current.get(msg.reqId);
            if (p) {
              pending.current.delete(msg.reqId);
              p.reject(new Error(msg.message));
              break;
            }
            const k = kaoPending.current.get(msg.reqId);
            if (k) {
              kaoPending.current.delete(msg.reqId);
              k.reject(new Error(msg.message));
              setState((s) => ({ ...s, kaoDownload: null }));
              break;
            }
          }
          setState((s) => ({ ...s, phase: "error", error: msg.message }));
          break;
        }
      }
    };

    worker.postMessage({
      type: "init",
      modelUrl: detector.url,
      lineModelUrl: DEFAULT_LINE_MODEL_URL,
      recognizerUrl: recognizer.url,
      labelsUrl: recognizer.labels,
      kaoModelUrl: kaoDetector.url,
      kaoLayout: kaoDetector.layout ?? "v5",
      kaoImgsz: kaoDetector.imgsz ?? 1024,
    } satisfies ToWorker);

    const inflight = pending.current;
    const kaoInflight = kaoPending.current;
    return () => {
      worker.terminate();
      workerRef.current = null;
      const dead = new Error("推論ワーカが終了しました");
      for (const p of inflight.values()) p.reject(dead);
      inflight.clear();
      for (const p of kaoInflight.values()) p.reject(dead);
      kaoInflight.clear();
    };
    // 初回マウント時 (と、使うと決まった時) のみ。以降のモデル変更は下の effect で差し替える。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    const w = workerRef.current;
    if (!w || detector.url === sentDetect.current) return;
    sentDetect.current = detector.url;
    setState((s) => ({ ...s, phase: "downloading", ep: null, error: null }));
    w.postMessage({ type: "setDetect", modelUrl: detector.url } satisfies ToWorker);
  }, [detector.url]);

  useEffect(() => {
    const w = workerRef.current;
    if (!w || recognizer.url === sentRecog.current) return;
    sentRecog.current = recognizer.url;
    setState((s) => ({ ...s, recogDownload: null }));
    w.postMessage({
      type: "setRecognizer",
      recognizerUrl: recognizer.url,
      labelsUrl: recognizer.labels,
    } satisfies ToWorker);
  }, [recognizer.url, recognizer.labels]);

  // エディタの「探すもの」選択 (花押/顔) が変わったら kaos 層の検出モデルを差し替える。
  // 文字/読みモデルとは独立に切り替えられる (同じデプロイに花押プロジェクトと
  // 顔プロジェクトが同居するため、ビルド時に 1 つへ固定できない)。
  useEffect(() => {
    const w = workerRef.current;
    if (!w || kaoDetector.id === sentKao.current) return;
    sentKao.current = kaoDetector.id;
    setState((s) => ({ ...s, kaoDownload: null }));
    w.postMessage({
      type: "setKaoDetector",
      modelUrl: kaoDetector.url,
      layout: kaoDetector.layout ?? "v5",
      imgsz: kaoDetector.imgsz ?? 1024,
    } satisfies ToWorker);
  }, [kaoDetector.id, kaoDetector.url, kaoDetector.layout, kaoDetector.imgsz]);

  /**
   * コマ全体を推論する。bitmap の所有権はワーカに移る (転送後は使えない)。
   * 呼び出し側は state.result を監視して完了を受け取る。
   */
  const segment = useCallback(
    (bitmap: ImageBitmap, opts: Pick<InferenceSettings, "mode" | "recognize" | "filterOutside">) => {
      const worker = workerRef.current;
      if (!worker) return;
      setState((s) => ({
        ...s,
        phase: "running",
        result: null,
        error: null,
        tiles: null,
        recog: null,
        interimBoxes: null,
        scan: null,
        findingLines: false,
      }));
      worker.postMessage(
        {
          type: "segment",
          bitmap,
          mode: opts.mode,
          showLines: false,
          filterOutside: opts.filterOutside,
          recognize: opts.recognize,
        } satisfies ToWorker,
        [bitmap],
      );
    },
    [],
  );

  /**
   * 指定 box だけを単字認識して候補 (topk) を返す。
   * topk は Firestore に保存しない方針なので、修正 UI を開く / 矩形を動かすたびに呼ぶ。
   * bitmap の所有権はワーカに移るので、呼び出し側は都度 loadBitmap して渡すこと。
   */
  const recognizeBoxes = useCallback((bitmap: ImageBitmap, boxes: Box[]): Promise<CharPred[]> => {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error("推論ワーカが未起動です"));
    const reqId = ++reqSeq.current;
    return new Promise<CharPred[]>((resolve, reject) => {
      pending.current.set(reqId, { resolve, reject });
      worker.postMessage({ type: "recognizeBoxes", reqId, bitmap, boxes } satisfies ToWorker, [
        bitmap,
      ]);
    });
  }, []);

  /**
   * コマ全体から花押/物体を検出する (選んだモデルは settings.kaoDetectorId)。
   * bitmap の所有権はワーカに移る。モデルは初回要求時にだけ取得し、以降は IndexedDB から読む。
   */
  const detectKao = useCallback(
    (bitmap: ImageBitmap): Promise<Box[]> => {
      const worker = workerRef.current;
      if (!worker) return Promise.reject(new Error("推論ワーカが未起動です"));
      if (KAO_DETECTORS.length === 0)
        return Promise.reject(new Error("花押検出モデルが設定されていません"));
      const reqId = ++reqSeq.current;
      return new Promise<Box[]>((resolve, reject) => {
        kaoPending.current.set(reqId, { resolve, reject });
        worker.postMessage(
          {
            type: "detectKao",
            reqId,
            bitmap,
            conf: kaoDetector.conf ?? KAO_CONF,
            iou: kaoDetector.iou ?? KAO_IOU,
          } satisfies ToWorker,
          [bitmap],
        );
      });
    },
    [kaoDetector.conf, kaoDetector.iou],
  );

  const reset = useCallback(() => {
    setState((s) => ({
      ...s,
      result: null,
      error: null,
      tiles: null,
      recog: null,
      interimBoxes: null,
      scan: null,
      findingLines: false,
    }));
  }, []);

  return { state, segment, recognizeBoxes, detectKao, reset, detector, recognizer, kaoDetector };
}

export type { Mode };
