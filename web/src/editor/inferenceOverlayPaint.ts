/**
 * 自動認識の経過を、画像の上の canvas に描く。
 *
 * 枠が数千になっても滑らかに動くよう、SVG の要素を増やさず 1 枚の canvas に描く。
 * 動きは次の実データに対応させている。飾りで「進んでいるように見せる」ことはしない。
 *   - 灯りが動く四角   … ワーカが今まさに調べている範囲
 *   - 明るくなる場所   … 調べ終えた範囲
 *   - 弾けて出る枠     … 検出で実際に見つかった枠
 *   - 伸びる糸         … 計算された読み順
 *   - 浮かび上がる字   … 認識の結果 (色は確からしさ)
 *   - 虫眼鏡           … いま読み終えた字の、元の画像
 * (灯りの動きだけは処理の速さと関係がない。「動いている」ことを示すための表示)
 * 読み進む速さは、人が読むときの緩急に寄せている (inferenceRun.ts の dwellMs)。
 * ただし処理と保存が終わるまでの間だけで、終わったら読み残しは一度に出す。
 */
import type { BBox } from '@/storage/types';

import { advanceReader, dwellMs, readingPace, type InferenceRun } from './inferenceRun';
import type { View } from './useImageView';

const POP_MS = 320;
const BOX_POP_MS = 300;
const LENS_R = 76;
// 色は校異源氏・通常ページのデザイン (和紙・墨・朱・藍) の --k-* に合わせる。
const SCAN = '#fbe7a1'; // --k-mark
const BOX = '#096fbe'; // --k-accent
const SHU = '#c0392b'; // --k-shu
const OK = '#2e7d5b'; // --k-ok
const PEND = '#a66a12'; // --k-pend
const PAPER = '#ffffff'; // --k-paper
const INK = '#1a1a1a'; // --k-ink
const MARK_FILL = (a: number) => `rgba(251,231,161,${a})`;
const REGION = SHU;
const FONT = '"Noto Serif JP","Hiragino Mincho ProN","Yu Mincho",serif';

export interface PaintState {
  reduced: boolean;
  last: number;
  started: number;
  wash: number;
  hadHoles: boolean;
  tileAt: number[];
  interimAt: number[];
  interimLast: BBox[];
  finalAt: number | null;
  hadInterim: boolean;
  head: number;
  reader: { pos: number; clock: number };
  glow: { x: number; y: number }[];
  revealAt: number[];
  layer: HTMLCanvasElement;
  layerDrawn: number;
  layerKey: string;
  lens: { x: number; y: number } | null;
  doneAt: number | null;
}

export function createPaintState(reduced: boolean, now: number): PaintState {
  return {
    reduced,
    last: now,
    started: now,
    wash: 0,
    hadHoles: false,
    tileAt: [],
    interimAt: [],
    interimLast: [],
    finalAt: null,
    hadInterim: false,
    head: 0,
    reader: { pos: 0, clock: 0 },
    glow: [],
    revealAt: [],
    layer: document.createElement('canvas'),
    layerDrawn: 0,
    layerKey: '',
    lens: null,
    doneAt: null,
  };
}

export interface PaintArgs {
  ctx: CanvasRenderingContext2D;
  st: PaintState;
  run: InferenceRun;
  view: View;
  w: number;
  h: number;
  dpr: number;
  now: number;
  image: HTMLImageElement | null;
  pageW: number;
  pageH: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** 読みの確からしさの色。白い縁取りの上に載せるので、紙にも暗い画像にも読める */
function confColor(conf: number): string {
  if (conf >= 0.8) return OK;
  if (conf >= 0.5) return PEND;
  return SHU;
}

function rectOf(b: BBox, v: View) {
  return {
    x: b[0] * v.scale + v.tx,
    y: b[1] * v.scale + v.ty,
    w: (b[2] - b[0]) * v.scale,
    h: (b[3] - b[1]) * v.scale,
  };
}

function brackets(
  ctx: CanvasRenderingContext2D,
  r: { x: number; y: number; w: number; h: number },
  len: number,
) {
  const l = Math.min(len, r.w / 2, r.h / 2);
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [
    [r.x, r.y, 1, 1],
    [r.x + r.w, r.y, -1, 1],
    [r.x, r.y + r.h, 1, -1],
    [r.x + r.w, r.y + r.h, -1, -1],
  ]) {
    ctx.moveTo(cx + dx * l, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * l);
  }
  ctx.stroke();
}

function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string) {
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size / 5);
  ctx.strokeStyle = 'rgba(255,253,248,0.96)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function labelSize(r: { w: number; h: number }) {
  return clamp(Math.min(r.w, r.h) * 0.85, 10, 30);
}

function paintWash(a: PaintArgs) {
  const { ctx, st, run, view, now } = a;
  const page = rectOf([0, 0, a.pageW, a.pageH], view);
  const target =
    run.stage === 'done'
      ? 0
      : run.stage === 'read' || run.stage === 'save'
        ? 0.18
        : 0.55;
  // 調べ終えた範囲は穴を開けて明るくしている。全部終わってから一面に暗くすると
  // 一瞬暗転するので、0 から入り直す。
  if (st.hadHoles && !run.scan) {
    st.wash = 0;
    st.hadHoles = false;
  }
  if (run.scan && run.scan.finished.length > 0) st.hadHoles = true;
  const dt = now - st.last;
  st.wash = st.reduced ? target : st.wash + (target - st.wash) * (1 - Math.exp(-dt / 220));
  if (st.wash < 0.004) return;

  ctx.fillStyle = `rgba(35,32,28,${st.wash})`;
  ctx.fillRect(page.x, page.y, page.w, page.h);

  if (!run.scan) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  run.scan.finished.forEach((t, i) => {
    st.tileAt[i] ??= now;
    const alpha = st.reduced ? 1 : Math.min(1, (now - st.tileAt[i]) / 700);
    const r = rectOf(t, view);
    ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  });
  ctx.restore();
}

/**
 * いま調べている範囲を、灯りで照らす。灯りは右の列の上から下へ、列を左へ移りながら動く。
 * 紙面を走査線でなぞる代わりに、人が目で追う順に見せる。
 */
function paintScan(a: PaintArgs) {
  const { ctx, st, run, view, now } = a;
  if (!run.scan) return;
  const dt = Math.min(64, now - st.last);
  run.scan.active.forEach((t, i) => {
    const r = rectOf(t, view);
    ctx.strokeStyle = 'rgba(255,253,248,0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    if (st.reduced) return;
    const cols = 4;
    const u = ((now - st.started) / 5200 + i * 0.27) % 1;
    const col = Math.floor(u * cols);
    const v = u * cols - col;
    const tx = r.x + r.w - ((col + 0.5) / cols) * r.w;
    const ty = r.y + r.h * (0.08 + 0.84 * v);
    const g = (st.glow[i] ??= { x: tx, y: ty });
    const k = 1 - Math.exp(-dt / 260);
    g.x += (tx - g.x) * k;
    g.y += (ty - g.y) * k;
    const radius = Math.max(70, Math.min(r.w, r.h) * 0.34);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-out';
    let grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, radius);
    grad.addColorStop(0, 'rgba(0,0,0,0.95)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.6)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.globalCompositeOperation = 'source-over';
    grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, radius);
    grad.addColorStop(0, MARK_FILL(0.22));
    grad.addColorStop(1, MARK_FILL(0));
    ctx.fillStyle = grad;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  });
}

function paintInterim(a: PaintArgs) {
  const { ctx, st, run, view, now } = a;
  if (run.interim.length > 0) st.interimLast = run.interim;
  const list = st.interimLast;
  if (list.length === 0) return;
  // 重なりの整理が終わったら途中の枠は消す。重複だった枠がここで消える。
  const fade = st.finalAt === null ? 1 : st.reduced ? 0 : 1 - (now - st.finalAt) / 350;
  if (fade <= 0) return;

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.strokeStyle = BOX;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  list.forEach((b, i) => {
    st.interimAt[i] ??= now + (st.reduced ? 0 : Math.random() * 520);
    const age = now - st.interimAt[i];
    if (age >= BOX_POP_MS) {
      const r = rectOf(b, view);
      ctx.rect(r.x, r.y, r.w, r.h);
    }
  });
  ctx.stroke();
  list.forEach((b, i) => {
    const age = now - st.interimAt[i];
    if (age < 0 || age >= BOX_POP_MS) return;
    drawPoppingBox(ctx, b, view, age / BOX_POP_MS, BOX);
  });
  ctx.restore();
}

function drawPoppingBox(ctx: CanvasRenderingContext2D, b: BBox, view: View, t: number, color: string) {
  const r = rectOf(b, view);
  const e = easeOut(t);
  const k = 1 + (1 - e) * 0.12;
  const w = r.w * k;
  const h = r.h * k;
  const x = r.x + (r.w - w) / 2;
  const y = r.y + (r.h - h) / 2;
  ctx.save();
  ctx.globalAlpha *= e;
  ctx.fillStyle = MARK_FILL(0.45 * (1 - e));
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function commitToLayer(a: PaintArgs, k: number) {
  const { st, run, view } = a;
  const box = run.boxes![k];
  const lctx = st.layer.getContext('2d');
  if (!lctx) return;
  const r = rectOf(box.b, view);
  lctx.setTransform(a.dpr, 0, 0, a.dpr, 0, 0);
  const color = box.char ? confColor(box.char.conf) : BOX;
  lctx.fillStyle = MARK_FILL(0.3);
  lctx.fillRect(r.x, r.y, r.w, r.h);
  if (box.char) {
    const fs = labelSize(r);
    haloText(lctx, box.char.label, r.x + r.w + fs * 0.6, r.y + r.h / 2, fs, color);
  }
}

function paintChars(a: PaintArgs) {
  const { ctx, st, run, view, now, w, h, dpr } = a;
  const boxes = run.boxes;
  if (!boxes) return;
  if (st.finalAt === null) {
    st.finalAt = now;
    st.hadInterim = st.interimLast.length > 0;
  }
  const n = boxes.length;
  if (n === 0) return;
  const dt = Math.min(64, now - st.last);
  const spread = st.hadInterim || st.reduced ? 0 : Math.min(900, n * 3);
  const delay = (i: number) => (n > 1 ? (i / (n - 1)) * spread : 0);

  // 枠
  ctx.strokeStyle = BOX;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  boxes.forEach((box, i) => {
    const age = now - st.finalAt! - delay(i);
    if (age >= BOX_POP_MS) {
      const r = rectOf(box.b, view);
      ctx.rect(r.x, r.y, r.w, r.h);
    }
  });
  ctx.stroke();
  if (spread > 0 && now - st.finalAt < spread + BOX_POP_MS) {
    boxes.forEach((box, i) => {
      const age = now - st.finalAt! - delay(i);
      if (age >= 0 && age < BOX_POP_MS) drawPoppingBox(ctx, box.b, view, age / BOX_POP_MS, BOX);
    });
  }

  // 読み位置。読まないときは読み順そのものを 1 回なぞる。
  const target = run.recognize ? run.read : n;
  const elapsedSinceFinal = now - st.finalAt;
  if (elapsedSinceFinal > spread || st.reduced) {
    // 保存まで終わったら、読み残しは一度に出す。動きのために結果を待たせない。
    if (st.reduced || run.stage === 'done') {
      st.reader = { pos: target, clock: 0 };
      st.head = target;
    } else {
      const pace = readingPace(n);
      st.reader = advanceReader(st.reader, target, boxes, pace, dt);
      const { pos, clock } = st.reader;
      st.head = pos < target ? pos + Math.min(0.99, clock / dwellMs(boxes[pos], boxes[pos - 1], pace)) : pos;
    }
  }
  const head = st.head;
  const done = Math.floor(head);
  while (st.revealAt.length < done) st.revealAt.push(now);

  // 読み終えた字: 落ち着いたものは下の層に焼き付ける (字が多くても重くならない)
  const key = `${view.scale}|${view.tx}|${view.ty}|${w}|${h}|${dpr}`;
  if (key !== st.layerKey) {
    st.layerKey = key;
    st.layerDrawn = 0;
    if (st.layer.width !== Math.round(w * dpr) || st.layer.height !== Math.round(h * dpr)) {
      st.layer.width = Math.round(w * dpr);
      st.layer.height = Math.round(h * dpr);
    } else {
      st.layer.getContext('2d')?.clearRect(0, 0, st.layer.width, st.layer.height);
    }
  }
  const popMs = st.reduced ? 0 : POP_MS;
  while (st.layerDrawn < done && now - st.revealAt[st.layerDrawn] >= popMs) {
    commitToLayer(a, st.layerDrawn);
    st.layerDrawn++;
  }
  ctx.drawImage(st.layer, 0, 0, w, h);

  paintThread(a, done, head);

  for (let k = st.layerDrawn; k < done; k++) {
    const box = boxes[k];
    const r = rectOf(box.b, view);
    const t = Math.min(1, (now - st.revealAt[k]) / POP_MS);
    ctx.fillStyle = MARK_FILL(0.55 * (1 - t) + 0.3 * t);
    ctx.fillRect(r.x, r.y, r.w, r.h);
    if (!box.char) continue;
    const fs = labelSize(r);
    // 墨がにじむように、その場で静かに現れる
    const e = easeOut(t);
    const size = Math.max(4, fs * (1 + (1 - e) * 0.18));
    const cx = r.x + r.w + fs * 0.6;
    const cy = r.y + r.h / 2;
    ctx.globalAlpha = e;
    haloText(ctx, box.char.label, cx, cy, size, confColor(box.char.conf));
    ctx.globalAlpha = 1;
  }

  paintLens(a, done);
  paintFinaleWave(a);
}

function paintThread(a: PaintArgs, done: number, head: number) {
  const { ctx, st, run, view } = a;
  const boxes = run.boxes!;
  if (done < 1) return;
  const center = (b: BBox) => ({
    x: ((b[0] + b[2]) / 2) * view.scale + view.tx,
    y: ((b[1] + b[3]) / 2) * view.scale + view.ty,
  });
  // 今読んでいる列だけ濃く引く。読み終えた列は薄く残す。
  let inColumn = new Path2D();
  const past = new Path2D();
  const jumps = new Path2D();
  let prev = center(boxes[0].b);
  for (let k = 1; k < done; k++) {
    const b = boxes[k].b;
    const p = center(b);
    // 上へ戻る線は次の列への移り。目立たせない。
    if (p.y < prev.y - (b[3] - b[1]) * view.scale) {
      past.addPath(inColumn);
      inColumn = new Path2D();
      jumps.moveTo(prev.x, prev.y);
      jumps.lineTo(p.x, p.y);
    } else {
      inColumn.moveTo(prev.x, prev.y);
      inColumn.lineTo(p.x, p.y);
    }
    prev = p;
  }
  const frac = head - done;
  let tip = prev;
  if (done < boxes.length && frac > 0) {
    const next = center(boxes[done].b);
    tip = { x: prev.x + (next.x - prev.x) * frac, y: prev.y + (next.y - prev.y) * frac };
    inColumn.moveTo(prev.x, prev.y);
    inColumn.lineTo(tip.x, tip.y);
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(192,57,43,0.25)';
  ctx.stroke(jumps);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(192,57,43,0.3)';
  ctx.stroke(past);
  ctx.lineWidth = 2.5;
  // 読み順の糸は朱。写本に朱で入れる句点や返り点の連想
  ctx.strokeStyle = 'rgba(192,57,43,0.85)';
  ctx.stroke(inColumn);
  if (!st.reduced && done < boxes.length) {
    ctx.save();
    ctx.shadowColor = SHU;
    ctx.shadowBlur = 14;
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function paintLens(a: PaintArgs, done: number) {
  const { ctx, st, run, view, w, h, now, image, pageW, pageH } = a;
  const boxes = run.boxes!;
  // 認識が速いと、表示が追いつく前に保存の段階へ進む。読み位置が進んでいる間は出す。
  if (st.reduced || !run.recognize || done < 1 || done >= boxes.length) return;
  const box = boxes[Math.min(done, boxes.length) - 1];
  if (!box.char) return;
  const r = rectOf(box.b, view);
  if (r.x + r.w < 0 || r.x > w || r.y + r.h < 0 || r.y > h) return;

  // 虫眼鏡は読み進む側 (左) に置く。入らなければ右へ。
  const gap = LENS_R + 26;
  let tx = r.x - gap;
  if (tx < LENS_R + 10) tx = r.x + r.w + gap;
  tx = clamp(tx, LENS_R + 10, Math.max(LENS_R + 10, w - LENS_R - 10));
  const ty = clamp(r.y + r.h / 2, LENS_R + 10, Math.max(LENS_R + 10, h - LENS_R - 50));
  const dt = Math.min(64, now - st.last);
  const k = 1 - Math.exp(-dt / 170);
  st.lens = st.lens ? { x: st.lens.x + (tx - st.lens.x) * k, y: st.lens.y + (ty - st.lens.y) * k } : { x: tx, y: ty };
  const { x, y } = st.lens;

  ctx.strokeStyle = 'rgba(255,253,248,0.9)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(r.x + r.w / 2, r.y + r.h / 2);
  ctx.stroke();
  ctx.strokeStyle = SHU;
  ctx.lineWidth = 2;
  ctx.strokeRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, LENS_R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#f7f9fb';
  ctx.fillRect(x - LENS_R, y - LENS_R, LENS_R * 2, LENS_R * 2);
  if (image?.complete && image.naturalWidth > 0) {
    const kx = image.naturalWidth / pageW;
    const ky = image.naturalHeight / pageH;
    const [x1, y1, x2, y2] = box.b;
    const size = Math.max(x2 - x1, y2 - y1) * 1.5;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    ctx.drawImage(
      image,
      (cx - size / 2) * kx,
      (cy - size / 2) * ky,
      size * kx,
      size * ky,
      x - LENS_R,
      y - LENS_R,
      LENS_R * 2,
      LENS_R * 2,
    );
  }
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 14;
  ctx.strokeStyle = PAPER;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, LENS_R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 読んだ字と確からしさ
  const text = box.char.label;
  const pct = `${Math.round(box.char.conf * 100)}%`;
  const bw = 112;
  const bh = 44;
  const bx = x - bw / 2;
  const by = y + LENS_R - 14;
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 12);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0'; // --k-line
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `700 30px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(text, bx + 36, by + bh / 2 + 1);
  ctx.font = '600 15px system-ui,sans-serif';
  ctx.fillStyle = confColor(box.char.conf);
  ctx.fillText(pct, bx + 82, by + bh / 2 + 1);
}

function paintFinaleWave(a: PaintArgs) {
  const { ctx, st, run, view, now } = a;
  if (run.stage === 'done' && st.doneAt === null) st.doneAt = now;
  if (st.doneAt === null || st.reduced || !run.boxes) return;
  const n = run.boxes.length;
  const front = ((now - st.doneAt) / 900) * n;
  const width = Math.max(8, n * 0.1);
  const from = Math.max(0, Math.floor(front - width));
  const to = Math.min(n, Math.ceil(front));
  for (let k = from; k < to; k++) {
    const r = rectOf(run.boxes[k].b, view);
    const alpha = 0.8 * (1 - (front - k) / width);
    ctx.fillStyle = MARK_FILL(clamp(alpha, 0, 0.8));
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
}

function paintRegions(a: PaintArgs) {
  const { ctx, st, run, view, now } = a;
  const boxes = run.boxes;
  if (!boxes) return;
  if (st.finalAt === null) st.finalAt = now;
  const step = boxes.length > 0 ? Math.min(140, 900 / boxes.length) : 0;
  boxes.forEach((box, i) => {
    const age = now - st.finalAt! - i * step;
    if (age < 0 && !st.reduced) return;
    const t = st.reduced ? 1 : clamp(age / 420, 0, 1);
    const e = easeOut(t);
    const r = rectOf(box.b, view);
    const off = (1 - e) * 46;
    ctx.save();
    ctx.globalAlpha = 0.2 + 0.8 * e;
    if (t < 1) {
      ctx.fillStyle = MARK_FILL(0.7 * (1 - t));
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    ctx.strokeStyle = REGION;
    ctx.lineWidth = 3;
    brackets(ctx, { x: r.x - off, y: r.y - off, w: r.w + off * 2, h: r.h + off * 2 }, 22);
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.font = '700 13px system-ui,sans-serif';
    const label = `${Math.round(box.s * 100)}%`;
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = REGION;
    ctx.fillRect(r.x, r.y - 20, tw, 20);
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, r.x + 5, r.y - 10);
    ctx.restore();
  });
}

/** 1 コマ分を描く。読み位置の整数部を返す (字幕の更新に使う) */
export function paint(a: PaintArgs): number {
  const { ctx, st, run, w, h, dpr, now } = a;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  paintWash(a);
  paintScan(a);
  paintInterim(a);
  if (run.kind === 'chars') paintChars(a);
  else paintRegions(a);
  st.last = now;
  return Math.floor(st.head);
}
