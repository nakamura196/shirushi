'use client';

/**
 * 自動認識の経過を、画像の上に重ねて見せる層。
 * 画面の操作を邪魔しない (pointer-events: none)。処理を待たせることもない。
 */
import { useEffect, useRef, type RefObject } from 'react';

import './inference-overlay.css';
import { createPaintState, paint, type PaintState } from './inferenceOverlayPaint';
import { runProgress, runSteps, stepOf, type InferenceRun, type RunStep } from './inferenceRun';
import type { View } from './useImageView';

export interface OverlayLabels {
  stepPrepare: string;
  stepDetect: string;
  stepRead: string;
  stepSave: string;
  image: string;
  model: string;
  detectPage: string;
  /** {total} = タイルの数 */
  detectTiles: string;
  /** 領域の検出の見出し */
  detectRegions: string;
  lines: string;
  reading: string;
  saving: string;
  /** {n} = 字数 */
  doneRead: string;
  doneChars: string;
  doneRegions: string;
  noneChars: string;
  noneRegions: string;
  seconds: string;
  seal: string;
  sealRegions: string;
  sure: string;
  unsure: string;
}

const STEP_LABEL: Record<RunStep, keyof OverlayLabels> = {
  prepare: 'stepPrepare',
  detect: 'stepDetect',
  read: 'stepRead',
  save: 'stepSave',
};

function titleOf(run: InferenceRun, labels: OverlayLabels): string {
  const n = run.boxes?.length ?? 0;
  switch (run.stage) {
    case 'image':
      return labels.image;
    case 'model':
      return labels.model;
    case 'detect':
      if (run.kind === 'regions') return labels.detectRegions;
      return run.tiles && run.tiles.total > 1
        ? labels.detectTiles.replace('{total}', String(run.tiles.total))
        : labels.detectPage;
    case 'lines':
      return labels.lines;
    case 'read':
      return labels.reading;
    case 'save':
      return labels.saving;
    case 'done': {
      if (n === 0) return run.kind === 'regions' ? labels.noneRegions : labels.noneChars;
      const tpl =
        run.kind === 'regions' ? labels.doneRegions : run.recognize ? labels.doneRead : labels.doneChars;
      return tpl.replace('{n}', n.toLocaleString());
    }
  }
}

function countOf(run: InferenceRun): string | null {
  if (run.stage === 'read' && run.boxes) {
    return `${run.read.toLocaleString()} / ${run.boxes.length.toLocaleString()}`;
  }
  if (run.stage === 'detect' && run.tiles && run.tiles.total > 1) {
    return `${run.tiles.done} / ${run.tiles.total}`;
  }
  if (run.stage === 'detect' && run.interim.length > 0) return run.interim.length.toLocaleString();
  if (run.stage === 'model' && run.download && run.download.total > 0) {
    return `${Math.round((run.download.loaded / run.download.total) * 100)}%`;
  }
  return null;
}

export function InferenceOverlay({
  run,
  view,
  width,
  height,
  imageRef,
  labels,
  onEnd,
}: {
  run: InferenceRun;
  view: View;
  width: number;
  height: number;
  imageRef: RefObject<HTMLImageElement | null>;
  labels: OverlayLabels;
  /** 読み終えて、できあがりの動きも終わったときに呼ぶ */
  onEnd?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tickerRef = useRef<HTMLSpanElement | null>(null);
  const tickerHeadRef = useRef<HTMLSpanElement | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ run, view, onEnd });

  useEffect(() => {
    latest.current = { run, view, onEnd };
  }, [run, view, onEnd]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      const rect = parent.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(parent);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    const st: PaintState = createPaintState(reduced, start);
    let shownHead = -1;
    let shownSec = -1;
    let frozen = false;
    let raf = 0;
    let endTimer: ReturnType<typeof setTimeout> | null = null;

    const frame = (now: number) => {
      const cur = latest.current;
      const head = paint({
        ctx,
        st,
        run: cur.run,
        view: cur.view,
        w,
        h,
        dpr,
        now,
        image: imageRef.current,
        pageW: width,
        pageH: height,
      });

      if (head !== shownHead && cur.run.boxes && cur.run.recognize) {
        shownHead = head;
        const chars = cur.run.boxes.slice(Math.max(0, head - 16), head).map((b) => b.char?.label ?? '');
        if (tickerRef.current) tickerRef.current.textContent = chars.slice(0, -1).join('');
        if (tickerHeadRef.current) tickerHeadRef.current.textContent = chars.at(-1) ?? '';
      }
      if (!frozen) {
        // 0.1 秒刻みで出す。保存が終わったら止める。
        const tenths = Math.floor((now - start) / 100);
        if (tenths !== shownSec && clockRef.current) {
          shownSec = tenths;
          clockRef.current.textContent = (tenths / 10).toFixed(1);
        }
        if (cur.run.stage === 'done') frozen = true;
      }
      // 読み残しは保存の完了で一度に出るので、ここで長く待つことはない
      const n = cur.run.boxes?.length ?? 0;
      if (cur.run.stage === 'done' && !endTimer && (cur.run.kind !== 'chars' || head >= n)) {
        rootRef.current?.classList.add('io-finished');
        endTimer = setTimeout(() => latest.current.onEnd?.(), 1300);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (endTimer) clearTimeout(endTimer);
      ro.disconnect();
    };
  }, [imageRef, width, height]);

  const steps = runSteps(run);
  const curStep = stepOf(run.stage);
  const curIndex = run.stage === 'done' ? steps.length : steps.indexOf(curStep);
  const progress = run.stage === 'done' ? 1 : runProgress(run);
  const count = countOf(run);
  const title = titleOf(run, labels);
  const finished = run.stage === 'done';
  const found = (run.boxes?.length ?? 0) > 0;

  return (
    <div ref={rootRef} className="io-root">
      <canvas ref={canvasRef} className="io-canvas" />
      <div className="io-card">
        {finished && found && (
          <span className="io-seal">{run.kind === 'regions' ? labels.sealRegions : labels.seal}</span>
        )}
        <ol className="io-steps">
          {steps.map((s, i) => (
            <li key={s} className={i < curIndex ? 'io-past' : i === curIndex ? 'io-now' : ''}>
              <i />
              {labels[STEP_LABEL[s]]}
            </li>
          ))}
        </ol>
        <div className="io-title">
          <span role="status">{title}</span>
          <span className="io-num">
            {count && <b>{count}</b>}
            <span className="io-clock">
              <span ref={clockRef}>0.0</span>
              {labels.seconds}
            </span>
          </span>
        </div>
        <div className={`io-bar${progress === null ? ' io-bar-wait' : ''}`}>
          <div style={progress === null ? undefined : { width: `${progress * 100}%` }} />
        </div>
        {run.kind === 'chars' && run.recognize && run.boxes && (
          <div className="io-reading">
            <span className="io-ticker" aria-hidden>
              <span ref={tickerRef} />
              <span ref={tickerHeadRef} className="io-ticker-head" />
            </span>
            {run.stage === 'read' && (
              <span className="io-legend">
                <i className="io-sure" />
                {labels.sure}
                <i className="io-unsure" />
                {labels.unsure}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
