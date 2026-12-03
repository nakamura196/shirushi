/** メインスレッド ⇄ 推論ワーカ間のメッセージ型定義。 */
import type { OutputLayout } from "../config";
import type { Box, CharPred, Mode, SegmentResult } from "../types";

// main → worker
export type ToWorker =
  | {
      type: "init";
      modelUrl: string;
      lineModelUrl: string;
      recognizerUrl: string;
      labelsUrl: string;
      /** 花押検出モデル。空文字なら花押の自動検出は無効 */
      kaoModelUrl: string;
      /** kaoModelUrl の出力レイアウト/入力一辺 (config.ts の DetectorSpec.layout/imgsz)。 */
      kaoLayout: OutputLayout;
      kaoImgsz: number;
    }
  | {
      type: "segment";
      bitmap: ImageBitmap;
      mode: Mode;
      showLines: boolean;
      filterOutside: boolean;
      recognize: boolean;
    }
  /** 検出モデルを差し替える(プロファイル切替・リロードなし) */
  | { type: "setDetect"; modelUrl: string }
  /** 認識モデルを差し替える(次回認識時に新モデルを遅延ロード) */
  | { type: "setRecognizer"; recognizerUrl: string; labelsUrl: string }
  /**
   * kaos 層 (花押/物体) の検出モデルを差し替える (エディタの「探すもの」選択)。
   * setRecognizer と同じく次回 detectKao 要求時に遅延ロードする
   * (花押/顔とも 200MB 超あり、選んだだけで即 DL を始めると無駄になるため)。
   */
  | { type: "setKaoDetector"; modelUrl: string; layout: OutputLayout; imgsz: number }
  /**
   * 指定 box だけを単字認識する。エディタで「修正 UI を開いた時」「矩形を動かした時」に使う。
   * topk は Firestore に保存しない方針 (1 コマ 1 ドキュメントの容量を食うため) なので、
   * 候補が必要になった時点でこれを呼んで取り直す。
   */
  | { type: "recognizeBoxes"; reqId: number; bitmap: ImageBitmap; boxes: Box[] }
  /** コマ全体から花押を検出する。モデルは初回要求時に遅延ロードする。 */
  | { type: "detectKao"; reqId: number; bitmap: ImageBitmap; conf: number; iou: number };

// worker → main
export type FromWorker =
  | { type: "download"; loaded: number; total: number; cached: boolean }
  | { type: "ready"; ep: string }
  | { type: "lineDownload"; loaded: number; total: number; cached: boolean }
  | { type: "lineReady" }
  | { type: "recogDownload"; loaded: number; total: number; cached: boolean }
  | { type: "recogReady" }
  | { type: "kaoDownload"; loaded: number; total: number; cached: boolean }
  | { type: "kaoReady" }
  /** detectKao の応答。reqId で要求と対応づける */
  | { type: "kaoDetected"; reqId: number; boxes: Box[] }
  | { type: "recog"; done: number; total: number }
  | { type: "tiles"; done: number; total: number }
  /** これから調べる範囲 (画像の座標 [x1,y1,x2,y2])。経過の表示に使う */
  | { type: "tileStart"; tiles: [number, number, number, number][] }
  /** 行の検出を始めた */
  | { type: "linesStart" }
  /** SAHI 実行中の暫定 box (NMS 前)。検出途中の様子を薄く描画するための速報 */
  | { type: "tileBoxes"; boxes: Box[] }
  /** 文字検出が完了した時点(認識前)で box を先に反映するための速報 */
  | { type: "detected"; result: SegmentResult; elapsedMs: number }
  /** 単字認識の途中経過(バッチごとに読みを順次反映) */
  | { type: "chars"; chars: (CharPred | null)[]; done: number; total: number }
  | { type: "result"; result: SegmentResult; elapsedMs: number }
  /** recognizeBoxes の応答。reqId で要求と対応づける */
  | { type: "recognized"; reqId: number; chars: CharPred[] }
  | { type: "error"; message: string; reqId?: number };
