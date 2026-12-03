export interface Box {
  /** [x1, y1, x2, y2] in original image pixel coordinates */
  xyxy: [number, number, number, number];
  conf: number;
}

export interface LineBox {
  xyxy: [number, number, number, number];
  conf: number;
  classId: number;
  className: string;
}

export type Method = "baseline" | "SAHI";
export type Mode = "auto" | "baseline" | "SAHI";

/** Metom 単字認識の1文字ぶんの予測 (label = 文字, conf = softmax 確率)。 */
export interface CharPred {
  label: string;
  conf: number;
  /** 上位候補 (label を含む、確率降順)。修正 UI の選択肢に使う。 */
  topk?: { label: string; conf: number }[];
}

export interface SegmentResult {
  imageSize: { width: number; height: number };
  downscaleRatio: number;
  method: Method;
  methodSelection: "自動判定" | "手動選択";
  autoRecommended: Method;
  nChars: number;
  boxes: Box[];
  /** 読み順 (右列→左列, 列内 上→下) に並べた boxes の index 配列 */
  readingOrder: number[];
  /** Metom 単字認識の結果 (要求時のみ)。boxes と同 index。未認識は null。 */
  chars?: (CharPred | null)[];
  /** NDL RTMDet の行/レイアウト検出 (要求時のみ) */
  lineBoxes: LineBox[];
  nLines: number;
  /** 行領域外として除外した文字数 (filterOutside 時) */
  nExcluded: number;
}
