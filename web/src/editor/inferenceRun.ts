/**
 * 自動認識の経過を、画面の動きに渡す形へ直す (描画はしない)。
 *
 * 動きの元になる値は、すべて推論ワーカから実際に届いたものだけにする。
 * 進み具合の棒も、実際の件数が分かるときだけ長さを持たせ、分からないときは
 * 「動いている」ことだけを示す表示にする (runProgress が null を返す)。
 */
import { readingSequence } from '@/inference/reading-order';
import type { CharPred } from '@/inference/types';
import type { InferenceState } from '@/inference/useInference';
import type { BBox } from '@/storage/types';

export type RunStage = 'image' | 'model' | 'detect' | 'lines' | 'read' | 'save' | 'done';
export type RunStep = 'prepare' | 'detect' | 'read' | 'save';

export interface RunBox {
  b: BBox;
  /** 検出の確からしさ */
  s: number;
  /** 読んだ結果。まだ読んでいない・読まない枠は null */
  char: CharPred | null;
}

interface Amount {
  loaded: number;
  total: number;
  cached: boolean;
}

export interface InferenceRun {
  kind: 'chars' | 'regions';
  stage: RunStage;
  /** 文字認識まで行うか */
  recognize: boolean;
  download: Amount | null;
  tiles: { done: number; total: number } | null;
  scan: { active: BBox[]; finished: BBox[] } | null;
  /** 検出の途中で見つかった枠 (重なりを整理する前) */
  interim: BBox[];
  /** 検出の結果。文字は読み順、領域は確からしさの高い順 */
  boxes: RunBox[] | null;
  /** 読み終えた字数 (読み順の先頭から数える) */
  read: number;
}

/** 読み順の先頭から、読み終えた字が何字続いているか */
export function countRead(boxes: readonly RunBox[]): number {
  const i = boxes.findIndex((b) => b.char === null);
  return i < 0 ? boxes.length : i;
}

function charStage(s: InferenceState, recognize: boolean): RunStage {
  if (s.result) return s.phase === 'running' && recognize ? 'read' : 'save';
  if (s.phase !== 'running') return 'image';
  if (s.findingLines) return 'lines';
  if (s.scan) return 'detect';
  return 'model';
}

export function charRunFrom(
  s: InferenceState,
  recognize: boolean,
  toCanvas: (b: BBox) => BBox,
): InferenceRun {
  const r = s.result;
  const boxes = r
    ? readingSequence(r.readingOrder, r.boxes.length).map((i) => ({
        b: toCanvas(r.boxes[i].xyxy),
        s: r.boxes[i].conf,
        char: r.chars?.[i] ?? null,
      }))
    : null;
  return {
    kind: 'chars',
    stage: charStage(s, recognize),
    recognize,
    download: s.recogDownload ?? s.lineDownload,
    tiles: s.tiles,
    scan: s.scan
      ? { active: s.scan.active.map(toCanvas), finished: s.scan.finished.map(toCanvas) }
      : null,
    interim: (s.interimBoxes ?? []).map((b) => toCanvas(b.xyxy)),
    boxes,
    read: boxes ? countRead(boxes) : 0,
  };
}

export function regionRunFrom(args: {
  imageReady: boolean;
  download: Amount | null;
  found: readonly { b: BBox; s: number }[] | null;
  width: number;
  height: number;
}): InferenceRun {
  const { imageReady, download, found, width, height } = args;
  const stage: RunStage = found ? 'save' : !imageReady ? 'image' : download ? 'model' : 'detect';
  return {
    kind: 'regions',
    stage,
    recognize: false,
    download,
    tiles: null,
    // 領域の検出はページ全体を 1 回で調べる。途中の経過はモデルから取れない。
    scan: stage === 'detect' ? { active: [[0, 0, width, height]], finished: [] } : null,
    interim: [],
    boxes: found
      ? [...found].sort((a, b) => b.s - a.s).map((f) => ({ b: f.b, s: f.s, char: null }))
      : null,
    read: 0,
  };
}

export function runSteps(run: Pick<InferenceRun, 'kind' | 'recognize'>): RunStep[] {
  return run.kind === 'chars' && run.recognize
    ? ['prepare', 'detect', 'read', 'save']
    : ['prepare', 'detect', 'save'];
}

export function stepOf(stage: RunStage): RunStep {
  if (stage === 'image' || stage === 'model') return 'prepare';
  if (stage === 'detect' || stage === 'lines') return 'detect';
  if (stage === 'read') return 'read';
  return 'save';
}

/** 実際の件数から求めた進み具合 (0〜1)。件数が分からない段階は null */
export function runProgress(run: InferenceRun): number | null {
  if (run.stage === 'model' && run.download && run.download.total > 0) {
    return Math.min(1, run.download.loaded / run.download.total);
  }
  if (run.stage === 'detect' && run.tiles && run.tiles.total > 1) {
    return run.tiles.done / run.tiles.total;
  }
  if (run.stage === 'read' && run.boxes && run.boxes.length > 0) {
    return run.read / run.boxes.length;
  }
  return null;
}

/** 1 字あたりの基準の時間 (ms)。字が多い頁ほど速く読み、1 頁の表示を数秒に収める */
export function readingPace(n: number): number {
  return Math.min(120, Math.max(22, 4500 / Math.max(1, n)));
}

/**
 * この字に目を留める時間 (ms)。人が読むときの緩急を、実際の結果から作る。
 * 確からしさの低い字は長く留まり、次の列の頭では一息おく。
 */
export function dwellMs(box: RunBox, prev: RunBox | undefined, pace: number): number {
  let k = 1;
  if (box.char) {
    if (box.char.conf < 0.5) k = 2.2;
    else if (box.char.conf < 0.8) k = 1.4;
  }
  if (prev && box.b[1] < prev.b[1] - (box.b[3] - box.b[1])) k *= 3;
  return pace * k;
}

export interface ReaderState {
  /** 読み終えた字数 */
  pos: number;
  /** 次の字に留まっている時間 (ms) */
  clock: number;
}

/**
 * 表示上の読み位置を進める。target (実際に読み終えた字数) を超えないので、
 * まだ読んでいない字を読んだように見せることはない。
 */
export function advanceReader(
  r: ReaderState,
  target: number,
  boxes: readonly RunBox[],
  pace: number,
  dtMs: number,
): ReaderState {
  let { pos, clock } = r;
  if (pos >= target) return { pos, clock: 0 };
  clock += dtMs;
  while (pos < target) {
    const d = dwellMs(boxes[pos], boxes[pos - 1], pace);
    if (clock < d) break;
    clock -= d;
    pos++;
  }
  return { pos, clock: pos >= target ? 0 : clock };
}
