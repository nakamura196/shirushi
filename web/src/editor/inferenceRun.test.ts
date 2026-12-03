import { describe, expect, it } from 'vitest';

import { readingSequence, toBoxOrder } from '@/inference/reading-order';
import type { InferenceState } from '@/inference/useInference';

import {
  advanceReader,
  charRunFrom,
  countRead,
  dwellMs,
  regionRunFrom,
  readingPace,
  runProgress,
  runSteps,
  stepOf,
} from './inferenceRun';

const base: InferenceState = {
  phase: 'ready',
  ep: 'wasm',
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

const result = (chars?: InferenceState['result'] extends infer R ? (R extends { chars?: infer C } ? C : never) : never) =>
  ({
    imageSize: { width: 100, height: 100 },
    downscaleRatio: 1,
    method: 'baseline',
    methodSelection: '自動判定',
    autoRecommended: 'baseline',
    nChars: 2,
    boxes: [
      { xyxy: [0, 0, 10, 10], conf: 0.5 },
      { xyxy: [50, 0, 60, 10], conf: 0.9 },
    ],
    readingOrder: [1, 0],
    chars,
    lineBoxes: [],
    nLines: 0,
    nExcluded: 0,
    elapsedMs: 10,
  }) as NonNullable<InferenceState['result']>;

const double = (b: [number, number, number, number]) =>
  b.map((v) => v * 2) as [number, number, number, number];

describe('charRunFrom の段階', () => {
  it('ワーカに渡す前は画像の読み込み', () => {
    expect(charRunFrom(base, true, double).stage).toBe('image');
  });
  it('調べる範囲が届く前はモデルの準備', () => {
    expect(charRunFrom({ ...base, phase: 'running' }, true, double).stage).toBe('model');
  });
  it('範囲が届いたら検出、行の検出が始まったら行', () => {
    const scan = { active: [[0, 0, 10, 10]] as [number, number, number, number][], finished: [] };
    expect(charRunFrom({ ...base, phase: 'running', scan }, true, double).stage).toBe('detect');
    expect(charRunFrom({ ...base, phase: 'running', scan, findingLines: true }, true, double).stage).toBe('lines');
  });
  it('検出が終わると読み、ワーカが終わると保存', () => {
    expect(charRunFrom({ ...base, phase: 'running', result: result() }, true, double).stage).toBe('read');
    expect(charRunFrom({ ...base, phase: 'ready', result: result() }, true, double).stage).toBe('save');
  });
  it('文字認識をしないなら読みの段階を通らない', () => {
    expect(charRunFrom({ ...base, phase: 'running', result: result() }, false, double).stage).toBe('save');
    expect(runSteps({ kind: 'chars', recognize: false })).toEqual(['prepare', 'detect', 'save']);
  });
});

describe('charRunFrom の内容', () => {
  it('枠を読み順に並べ、コマの座標に直す', () => {
    const run = charRunFrom({ ...base, phase: 'running', result: result() }, true, double);
    expect(run.boxes?.map((b) => b.b)).toEqual([
      [100, 0, 120, 20],
      [0, 0, 20, 20],
    ]);
  });
  it('読み順の先頭から読めた字数を数える', () => {
    const run = charRunFrom(
      { ...base, phase: 'running', result: result([null, { label: 'あ', conf: 0.9 }]) },
      true,
      double,
    );
    expect(run.read).toBe(1);
    expect(run.boxes?.[0].char?.label).toBe('あ');
    expect(run.boxes?.[1].char).toBeNull();
  });
  it('途中で先頭が欠けていれば 0 字', () => {
    expect(countRead([{ b: [0, 0, 1, 1], s: 1, char: null }])).toBe(0);
  });
});

describe('regionRunFrom', () => {
  const args = { imageReady: true, download: null, found: null, width: 40, height: 20 };
  it('モデルの取得中はモデルの段階', () => {
    expect(regionRunFrom({ ...args, download: { loaded: 1, total: 2, cached: false } }).stage).toBe('model');
  });
  it('検出中はページ全体を範囲にする', () => {
    expect(regionRunFrom(args).scan?.active).toEqual([[0, 0, 40, 20]]);
  });
  it('結果は確からしさの高い順', () => {
    const run = regionRunFrom({
      ...args,
      found: [
        { b: [0, 0, 1, 1], s: 0.2 },
        { b: [2, 2, 3, 3], s: 0.8 },
      ],
    });
    expect(run.stage).toBe('save');
    expect(run.boxes?.map((b) => b.s)).toEqual([0.8, 0.2]);
  });
});

describe('runProgress', () => {
  const run = charRunFrom(base, true, double);
  it('件数の分からない段階は null', () => {
    expect(runProgress(run)).toBeNull();
    expect(runProgress({ ...run, stage: 'detect', tiles: { done: 0, total: 1 } })).toBeNull();
  });
  it('タイルの数から求める', () => {
    expect(runProgress({ ...run, stage: 'detect', tiles: { done: 3, total: 12 } })).toBe(0.25);
  });
  it('読み終えた字数から求める', () => {
    const boxes = [
      { b: [0, 0, 1, 1] as [number, number, number, number], s: 1, char: { label: 'あ', conf: 1 } },
      { b: [0, 0, 1, 1] as [number, number, number, number], s: 1, char: null },
    ];
    expect(runProgress({ ...run, stage: 'read', boxes, read: 1 })).toBe(0.5);
  });
});

describe('人が読むような進み方', () => {
  const box = (y: number, conf: number | null) => ({
    b: [0, y, 10, y + 10] as [number, number, number, number],
    s: 1,
    char: conf === null ? null : { label: 'あ', conf },
  });
  it('確からしさの低い字ほど長く留まる', () => {
    expect(dwellMs(box(0, 0.3), undefined, 100)).toBeGreaterThan(dwellMs(box(0, 0.9), undefined, 100));
  });
  it('次の列の頭では一息おく', () => {
    expect(dwellMs(box(0, 0.9), box(100, 0.9), 100)).toBe(300);
    expect(dwellMs(box(20, 0.9), box(0, 0.9), 100)).toBe(100);
  });
  it('字が多いほど 1 字を速く読むが、速さに上限下限がある', () => {
    expect(readingPace(10)).toBe(120);
    expect(readingPace(100)).toBe(45);
    expect(readingPace(100000)).toBe(22);
  });
  it('実際に読み終えた字数を超えない', () => {
    const boxes = [box(0, 0.9), box(20, 0.9), box(40, null)];
    let r = { pos: 0, clock: 0 };
    for (let i = 0; i < 100; i++) r = advanceReader(r, 2, boxes, 10, 16);
    expect(r).toEqual({ pos: 2, clock: 0 });
  });
});

describe('stepOf', () => {
  it('完了は保存の段に含める', () => {
    expect(stepOf('done')).toBe('save');
    expect(stepOf('lines')).toBe('detect');
  });
});

describe('読み順での認識', () => {
  it('readingSequence は抜けと重複と範囲外を直す', () => {
    expect(readingSequence([2, 2, 9, 0], 4)).toEqual([2, 0, 1, 3]);
  });
  it('toBoxOrder は元の枠の順に戻し、未了は null', () => {
    expect(toBoxOrder(['a'], [2, 0, 1], 3)).toEqual([null, null, 'a']);
    expect(toBoxOrder(['a', 'b', 'c'], [2, 0, 1], 3)).toEqual(['b', 'c', 'a']);
  });
});
