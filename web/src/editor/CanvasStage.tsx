'use client';

/**
 * コマ画像の上に注記の矩形を重ねて表示・編集する舞台。
 *
 * 表示は <img> + SVG オーバーレイ。SVG にしているのは、当たり判定と矩形描画を
 * ブラウザに任せられて、拡大しても線が潰れないため。
 *
 * 座標はすべて画像の原寸ピクセル。画面座標との変換は useImageView に集約している。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NotePoint } from '@/domain/notes';
import { noteBodyText } from '@/domain/noteHtml';
import type { BBox, CharAnnotation, KaoAnnotation, NoteAnnotation } from '@/storage/types';
import { useImageView } from './useImageView';
import { LABEL_MIN_PX, labelScreenSize, layoutLabels } from './labelLayout';
import { InferenceOverlay, type OverlayLabels } from './InferenceOverlay';
import type { InferenceRun } from './inferenceRun';
import {
  isDrawablePolygon,
  movePoint,
  normalizeQuadOrder,
  pointInPolygon,
  polygonArea,
  svgPoints,
  translatePoints,
  vertexAt,
} from './noteGeometry';

/** `noteRect` / `notePolygon` は自由注記 (notes, migrations/0032) を描く道具。 */
export type Tool = 'select' | 'char' | 'kao' | 'noteRect' | 'notePolygon' | 'pan';

export interface Selection {
  kind: 'char' | 'kao' | 'note';
  id: string;
}

/** 注記の形。矩形は b、多角形は points (画像のピクセル)。 */
export type NoteGeom = { shape: 'rect'; b: BBox } | { shape: 'polygon'; points: NotePoint[] };

export interface StageApi {
  centerOn: (b: BBox) => void;
  /** 矩形を余白付きで画面いっぱいに拡大する (2 画面の拡大側で使う) */
  fitBox: (b: BBox) => void;
  fit: () => void;
}

interface Props {
  /** 自動認識の経過。動いている間だけ渡す */
  inferenceRun?: InferenceRun | null;
  /** 認識を走らせるたびに変える (経過の表示をやり直すため) */
  inferenceRunKey?: number;
  overlayLabels?: OverlayLabels;
  onOverlayEnd?: () => void;
  imageUrl: string;
  fallbackUrl: string | null;
  width: number;
  height: number;
  chars: CharAnnotation[];
  kaos: KaoAnnotation[];
  /** 自由注記。渡さなければ注記の層は無い (従来どおり)。 */
  notes?: NoteAnnotation[];
  showNotes?: boolean;
  /** 注記を描き終えた (矩形をドラッグし終えた / 多角形を閉じた)。4 点の多角形は 左上→左下→右下→右上 に並べてある */
  onNoteDrawn?: (g: NoteGeom) => void;
  /** 注記を動かした・伸縮した・頂点を動かした */
  onNoteChanged?: (id: string, g: NoteGeom) => void;
  tool: Tool;
  selection: Selection | null;
  showChars: boolean;
  showKaos: boolean;
  /**
   * `kaos.person`（= クラス）ごとの枠の色 (migrations/0016)。
   * 未設定のプロジェクトでは渡らない／空なので、従来の色の出し分けがそのまま効く。
   */
  classColors?: Readonly<Record<string, string>>;
  /**
   * `kaos.person`（= クラス）ごとの表示名 (migrations/0016)。
   * 枠の上のラベルに、データの生値ではなく設定した名前を出すために使う
   * （`face` ではなく「顔」）。未設定のプロジェクトでは渡らないので生値のまま。
   */
  classNames?: Readonly<Record<string, string>>;
  showLabels: boolean;
  /** 方眼を出すか。位置合わせの目安に使う */
  showGrid: boolean;
  /** 表示専用の明るさ・コントラスト調整 (C4)。<img> の style.filter にそのまま渡す。 */
  imageFilter?: string;
  /** 一覧サイドバー (C5) で「隠す」にした注記の id。描画もヒット判定もしない。 */
  hiddenIds?: ReadonlySet<string>;
  /** 一覧サイドバー (C5) で「ロック」した注記の id。選べるが動かせない・伸縮できない。 */
  lockedIds?: ReadonlySet<string>;
  readOnly: boolean;
  onSelect: (sel: Selection | null) => void;
  onDrawn: (kind: 'char' | 'kao', box: BBox) => void;
  onMoved: (sel: Selection, box: BBox) => void;
  onApi?: (api: StageApi) => void;
  /** The image (or its fallback) has finished loading. */
  onImageLoad?: () => void;
  /**
   * 写真全体の側 (2 画面の小さい方) で、もう一方がいま拡大している範囲を示す枠。
   * 縮小表示では選んだ枠そのものが小さすぎて、どこを見ているのか分からないため。
   */
  focusBox?: BBox | null;
}

/** リサイズハンドルの半径 (画面 px 相当。scale で割って画像座標に直す)。 */
const HANDLE = 5;

function norm(a: { x: number; y: number }, b: { x: number; y: number }): BBox {
  return [
    Math.round(Math.min(a.x, b.x)),
    Math.round(Math.min(a.y, b.y)),
    Math.round(Math.max(a.x, b.x)),
    Math.round(Math.max(a.y, b.y)),
  ];
}

/**
 * 矩形の四隅。`anchor` は掴んだ時に固定される対角の点で、`cursor` は見た目。
 * 四隅すべてから伸縮できるようにするための土台。
 */
function corners(b: BBox) {
  const [x1, y1, x2, y2] = b;
  return [
    { x: x1, y: y1, anchor: { x: x2, y: y2 }, cursor: 'nwse-resize' },
    { x: x2, y: y1, anchor: { x: x1, y: y2 }, cursor: 'nesw-resize' },
    { x: x1, y: y2, anchor: { x: x2, y: y1 }, cursor: 'nesw-resize' },
    { x: x2, y: y2, anchor: { x: x1, y: y1 }, cursor: 'nwse-resize' },
  ];
}

export type Grip =
  | { kind: 'corner'; anchor: { x: number; y: number }; cursor: string }
  | { kind: 'inside' };

/**
 * 点 `p` が矩形 `b` のどこに当たるか。四隅（±`h` の範囲）を内側より優先する。
 * 当たらなければ null。
 */
/**
 * Which grips the draw tool keeps for a box of this kind. Character boxes keep the inside
 * (move); other boxes keep the corners only, so a new box can be drawn inside them.
 */
export function drawToolGripFor(kind: 'char' | 'kao' | 'note', grip: Grip | null): Grip | null {
  if (grip?.kind === 'inside' && kind !== 'char') return null;
  return grip;
}

export function gripAt(b: BBox, p: { x: number; y: number }, h: number): Grip | null {
  for (const c of corners(b)) {
    if (Math.abs(p.x - c.x) < h && Math.abs(p.y - c.y) < h) {
      return { kind: 'corner', anchor: c.anchor, cursor: c.cursor };
    }
  }
  return p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3] ? { kind: 'inside' } : null;
}

/**
 * 方眼の線を引く位置（画像の原寸ピクセル）を返す。
 *
 * `step` は画像座標での間隔だが、**画面上で細かくなりすぎたら間引く**。
 * 引かないと、縮小表示のときに線が潰れて灰色の面になり、かえって見づらい
 * うえに数千本の要素を描くことになる。
 */
export function gridLines(
  width: number,
  height: number,
  step: number,
  scale: number,
  minOnScreen = 12,
): { xs: number[]; ys: number[]; step: number } {
  let s = Math.max(1, Math.round(step));
  while (s * scale < minOnScreen) s *= 2;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = s; x < width; x += s) xs.push(x);
  for (let y = s; y < height; y += s) ys.push(y);
  return { xs, ys, step: s };
}

/** 描く道具が作る層。注記の多角形はドラッグではなくクリックで描くので含めない。 */
const drawKindOf = (tool: Tool): 'char' | 'kao' | 'note' | null =>
  tool === 'char' ? 'char' : tool === 'kao' ? 'kao' : tool === 'noteRect' ? 'note' : null;

const noteColor = 'var(--color-anno-note)';

const charColor = (c: CharAnnotation): string =>
  c.provenance === 'fixed' ? 'var(--color-anno-char-fixed)' : 'var(--color-anno-char)';

/**
 * 領域の枠の色。
 *
 * **却下は必ず却下の色 (破線とセット)。** クラスの色より「これは違うと判定した」の方が
 * 強い情報で、そこを色で見分けられなくすると、消していないことが伝わらなくなる。
 * 却下でなく、かつプロジェクトがそのクラスに色を決めていれば (migrations/0016) その色。
 * クラスの色が無ければ従来どおり出所 (fixed / それ以外) で出し分ける。
 */
const kaoColor = (k: KaoAnnotation, classColors?: Readonly<Record<string, string>>): string => {
  if (k.provenance === 'rejected') return 'var(--color-anno-rejected)';
  const byClass = classColors?.[k.person];
  if (byClass) return byClass;
  return k.provenance === 'fixed' ? 'var(--color-anno-kao-fixed)' : 'var(--color-anno-kao)';
};

export function CanvasStage(props: Props) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const { imageUrl, fallbackUrl, width, height, chars, kaos, tool, selection, readOnly } = props;
  const notes = props.notes;
  const showNotes = !!notes && (props.showNotes ?? true);
  const { containerRef, view, toImage, fit, zoomAt, panBy, centerOn, fitBox } = useImageView();
  const hiddenIds = props.hiddenIds;
  const lockedIds = props.lockedIds;
  const isHidden = (id: string) => hiddenIds?.has(id) ?? false;
  const isLocked = (id: string) => lockedIds?.has(id) ?? false;

  const [src, setSrc] = useState(imageUrl);
  /** 画面の欄の大きさ。枠の名前を見えている範囲に収めるのに使う (editor/labelLayout.ts)。 */
  const [stageSize, setStageSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setStageSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef]);
  /**
   * いまカーソルがある画像座標。CVAT と同じ十字ガイドに使う。
   * **方眼より正確に合わせられる**のは、線が動く点に追従するので、離れた場所の
   * 文字の縁や罫と同じ高さ・同じ幅に揃えられるため。方眼は位置が固定なので合わない。
   */
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<
    | {
        kind: 'draw';
        what: 'char' | 'kao' | 'note';
        from: { x: number; y: number };
        to: { x: number; y: number };
      }
    | {
        kind: 'move';
        sel: Selection;
        start: BBox;
        from: { x: number; y: number };
        to: { x: number; y: number };
      }
    // anchor = 掴んだ角の**対角**。ここを固定して反対側だけを動かす。
    | { kind: 'resize'; sel: Selection; anchor: { x: number; y: number }; to: { x: number; y: number } }
    // 注記の多角形の頂点を 1 つ動かす。
    | { kind: 'vertex'; id: string; index: number; to: { x: number; y: number } }
    | { kind: 'pan'; last: { x: number; y: number } }
    | null
  >(null);
  /**
   * 描きかけの多角形の頂点。クリックのたびに 1 点足す。道具を替えたら捨てる
   * (下の `polyFor` と同じく、effect ではなく描画中に直す)。
   */
  const [poly, setPoly] = useState<NotePoint[] | null>(null);
  const [polyFor, setPolyFor] = useState(tool);
  if (polyFor !== tool) {
    setPolyFor(tool);
    setPoly(null);
  }
  const noteById = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);
  // 画像の上でのホバー表示 (<title>) に出す本文。HTML を毎回読み直さないよう、注記が変わったときだけ作る。
  const noteTitles = useMemo(
    () => new Map((notes ?? []).map((n) => [n.id, noteBodyText(n.body, n.bodyFormat).slice(0, 200)])),
    [notes],
  );

  // 画像が差し替わったら、フォールバックに落ちていた src を元に戻す。
  // effect ではなく描画中に直すのが React の作法 (「props が変わった時に state を
  // 調整する」形)。effect でやると、古い画像で 1 度描いてから差し替わる。
  const [srcFor, setSrcFor] = useState(imageUrl);
  if (srcFor !== imageUrl) {
    setSrcFor(imageUrl);
    setSrc(imageUrl);
  }

  useEffect(() => {
    if (width && height) fit(width, height);
  }, [width, height, fit]);

  const onApi = props.onApi;
  useEffect(() => {
    onApi?.({ centerOn, fitBox: (b: BBox) => fitBox(b, width, height), fit: () => fit(width, height) });
  }, [onApi, centerOn, fitBox, fit, width, height]);

  // wheel は passive 既定で preventDefault が効かないため、明示的に登録する。
  const stageRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [zoomAt]);

  const boxOf = useCallback(
    (sel: Selection): BBox | null => {
      const e =
        sel.kind === 'char'
          ? chars.find((c) => c.id === sel.id)
          : sel.kind === 'kao'
            ? kaos.find((k) => k.id === sel.id)
            : noteById.get(sel.id);
      return e ? e.b : null;
    },
    [chars, kaos, noteById],
  );
  /** 選んでいる注記が多角形ならその注記 (四隅の伸縮ではなく頂点を動かす)。 */
  const selPolygon =
    selection?.kind === 'note' && noteById.get(selection.id)?.shape === 'polygon' ? noteById.get(selection.id)! : null;
  const layerShown = (kind: Selection['kind']) =>
    kind === 'char' ? props.showChars : kind === 'kao' ? props.showKaos : showNotes;

  /** 描きかけの多角形を閉じる。点が足りない・面積が無いときは何もしない。 */
  const onNoteDrawn = props.onNoteDrawn;
  const closePoly = useCallback(
    (pts: NotePoint[]) => {
      if (!isDrawablePolygon(pts)) return;
      onNoteDrawn?.({ shape: 'polygon', points: normalizeQuadOrder(pts) });
      setPoly(null);
    },
    [onNoteDrawn],
  );

  // 多角形を描いている間だけ Enter / Esc / Backspace を受ける。編集画面全体のキー操作
  // (Backspace = 選んだ注記を消す、Esc = 選択を外す) より先に、document の捕捉段階で取る。
  useEffect(() => {
    if (!poly) return;
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
      if (e.key === 'Enter') closePoly(poly);
      else if (e.key === 'Escape') setPoly(null);
      else if (e.key === 'Backspace' || e.key === 'Delete') setPoly(poly.length > 1 ? poly.slice(0, -1) : null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', h, true);
    return () => document.removeEventListener('keydown', h, true);
  }, [poly, closePoly]);

  /**
   * Lets the draw tool adjust the box that was just drawn, without switching tools.
   * Only the selected box can be gripped, and only when it has the same kind as the tool
   * (so drawing a character while a region is selected always draws), is visible,
   * and is neither locked nor read-only. Everywhere else the tool draws as usual.
   *
   * What can be gripped depends on the kind (2026-11-20):
   * - Character boxes ('char'): the corners resize and the inside moves. Characters never
   *   nest, so dragging inside the last character to nudge it is safe (requested in #58).
   * - Other boxes ('kao', 'note'): corners only. Islamic-architecture boxes nest
   *   (a capital inside a column, muqarnas inside a minaret), and when the inside moved the
   *   selected box, the inner box could not be drawn. Move these with the select tool.
   */
  const drawToolGrip = (p: { x: number; y: number }): Grip | null => {
    const kind = drawKindOf(tool);
    if (!kind) return null;
    if (readOnly || !selection || selection.kind !== kind) return null;
    if (isLocked(selection.id) || isHidden(selection.id)) return null;
    if (!layerShown(selection.kind)) return null;
    if (selPolygon) return null;
    const b = boxOf(selection);
    // 四隅は見えている四角の範囲だけ。選択の道具より狭くする。縦書きでは次の字の
    // 描き始めが直前の枠の左下の角のすぐ近くに来るので、広いと描くつもりが伸縮になる。
    return drawToolGripFor(kind, b ? gripAt(b, p, HANDLE / view.scale) : null);
  };

  /*
   * 2 本指のピンチで拡大縮小・移動する (スマホ向け、2026-11-15)。
   * ホイールしか無く、スマホでは拡大できなかった。2 本目の指が触れたら、1 本目で
   * 始めていた描画・移動は**確定せずに捨てる** (ピンチのつもりで枠ができないように)。
   */
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null);
  const pinchState = () => {
    const [a, b] = [...touches.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const capture = () => (e.target as Element).setPointerCapture(e.pointerId);

    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2) {
        if (touches.current.size === 2) pinch.current = pinchState();
        setDrag(null);
        capture();
        return;
      }
    }

    if (e.button === 1 || tool === 'pan' || e.shiftKey) {
      setDrag({ kind: 'pan', last: { x: e.clientX, y: e.clientY } });
      capture();
      return;
    }
    const p = toImage(e.clientX, e.clientY);

    const drawKind = drawKindOf(tool);
    if (!readOnly && drawKind) {
      const grip = drawToolGrip(p);
      const b = selection && boxOf(selection);
      if (grip && selection && b) {
        setDrag(
          grip.kind === 'corner'
            ? { kind: 'resize', sel: selection, anchor: grip.anchor, to: p }
            : { kind: 'move', sel: selection, start: b, from: p, to: p },
        );
        capture();
        return;
      }
      setDrag({ kind: 'draw', what: drawKind, from: p, to: p });
      capture();
      return;
    }

    // 注記の多角形: クリックで頂点を足す。最初の点 (3 点以上のとき) か直前の点
    // (= ダブルクリック) の近くを押したら閉じる。
    if (!readOnly && tool === 'notePolygon') {
      const h = (HANDLE * 2) / view.scale;
      if (poly && poly.length >= 3 && (vertexAt([poly[0]], p, h) === 0 || vertexAt([poly[poly.length - 1]], p, h) === 0)) {
        closePoly(poly);
        return;
      }
      if (!poly) props.onSelect(null);
      setPoly([...(poly ?? []), [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]]);
      return;
    }

    if (tool !== 'select') return;

    // 選んでいる多角形の注記の頂点を掴んだか。
    if (!readOnly && selPolygon && !isLocked(selPolygon.id) && selPolygon.points) {
      const i = vertexAt(selPolygon.points, p, (HANDLE * 2) / view.scale);
      if (i >= 0) {
        setDrag({ kind: 'vertex', id: selPolygon.id, index: i, to: p });
        capture();
        return;
      }
    }

    // 選択中の矩形の**四隅**のどれかを掴んだか。掴んだ角の対角を固定点にする。
    // ロック中は掴ませない (C5) — 一覧サイドバーでロックした注記は動かせない。
    if (!readOnly && selection && !selPolygon && !isLocked(selection.id)) {
      const b = boxOf(selection);
      if (b) {
        const grip = gripAt(b, p, (HANDLE * 2) / view.scale);
        if (grip?.kind === 'corner') {
          setDrag({ kind: 'resize', sel: selection, anchor: grip.anchor, to: p });
          capture();
          return;
        }
      }
    }

    // 重なっている時は一番小さい (= 手前にある) 矩形を選ぶ
    const hits: { sel: Selection; area: number; b: BBox }[] = [];
    const inside = (b: BBox) => p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3];
    // 非表示 (C5) にした注記はクリックでも拾わない。「一時的に邪魔なものを避ける」ための
    // 表示切り替えなので、下に隠れている物を選べてしまうと避けた意味が無い。
    if (props.showChars) {
      for (const c of chars) {
        if (isHidden(c.id)) continue;
        if (inside(c.b)) {
          hits.push({
            sel: { kind: 'char', id: c.id },
            area: (c.b[2] - c.b[0]) * (c.b[3] - c.b[1]),
            b: c.b,
          });
        }
      }
    }
    if (props.showKaos) {
      for (const k of kaos) {
        if (isHidden(k.id)) continue;
        if (inside(k.b)) {
          hits.push({
            sel: { kind: 'kao', id: k.id },
            area: (k.b[2] - k.b[0]) * (k.b[3] - k.b[1]),
            b: k.b,
          });
        }
      }
    }

    if (showNotes) {
      for (const n of notes ?? []) {
        if (isHidden(n.id)) continue;
        const hit = n.shape === 'polygon' && n.points ? pointInPolygon(p, n.points) : inside(n.b);
        if (hit) {
          hits.push({
            sel: { kind: 'note', id: n.id },
            area: n.shape === 'polygon' && n.points ? polygonArea(n.points) : (n.b[2] - n.b[0]) * (n.b[3] - n.b[1]),
            b: n.b,
          });
        }
      }
    }

    if (hits.length === 0) {
      props.onSelect(null);
      setDrag({ kind: 'pan', last: { x: e.clientX, y: e.clientY } });
      capture();
      return;
    }
    hits.sort((a, b) => a.area - b.area);
    const hit = hits[0];
    props.onSelect(hit.sel);
    // ロック中でも選ぶことはできる (ロックを外す操作の入口を残す) が、動かせない。
    if (!readOnly && !isLocked(hit.sel.id)) {
      setDrag({ kind: 'move', sel: hit.sel, start: hit.b, from: p, to: p });
      capture();
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current) {
        if (touches.current.size < 2) return;
        const prev = pinch.current;
        const cur = pinchState();
        panBy(cur.cx - prev.cx, cur.cy - prev.cy);
        zoomAt(cur.cx, cur.cy, cur.dist / prev.dist);
        pinch.current = cur;
        return;
      }
    }
    setCursor(toImage(e.clientX, e.clientY));
    if (!drag) return;
    if (drag.kind === 'pan') {
      panBy(e.clientX - drag.last.x, e.clientY - drag.last.y);
      setDrag({ kind: 'pan', last: { x: e.clientX, y: e.clientY } });
      return;
    }
    const p = toImage(e.clientX, e.clientY);
    setDrag({ ...drag, to: p });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touches.current.delete(e.pointerId);
      setCursor(null);
      if (pinch.current) {
        // 指が 1 本残っても、離し終えるまでは何もしない (残った指で描き始めない)。
        if (touches.current.size === 0) pinch.current = null;
        return;
      }
    }
    if (!drag) return;
    if (drag.kind === 'draw') {
      const b = norm(drag.from, drag.to);
      // 誤クリックで極小の矩形ができるのを防ぐ
      if (b[2] - b[0] >= 4 && b[3] - b[1] >= 4) {
        if (drag.what === 'note') props.onNoteDrawn?.({ shape: 'rect', b });
        else props.onDrawn(drag.what, b);
      }
    } else if (drag.kind === 'vertex') {
      const n = noteById.get(drag.id);
      if (n?.points) {
        const moved = movePoint(n.points, drag.index, drag.to);
        // 頂点を動かして回り方が逆になったら、最初の点を左上のまま並べ直す (4 点のときだけ)。
        if (isDrawablePolygon(moved)) props.onNoteChanged?.(drag.id, { shape: 'polygon', points: normalizeQuadOrder(moved) });
      }
    } else if (drag.kind === 'move' && drag.sel.kind === 'note') {
      const dx = Math.round(drag.to.x - drag.from.x);
      const dy = Math.round(drag.to.y - drag.from.y);
      const n = noteById.get(drag.sel.id);
      if (n && (dx !== 0 || dy !== 0)) {
        props.onNoteChanged?.(
          n.id,
          n.shape === 'polygon' && n.points
            ? { shape: 'polygon', points: translatePoints(n.points, dx, dy) }
            : { shape: 'rect', b: [drag.start[0] + dx, drag.start[1] + dy, drag.start[2] + dx, drag.start[3] + dy] },
        );
      }
    } else if (drag.kind === 'resize' && drag.sel.kind === 'note') {
      const b = norm(drag.anchor, drag.to);
      if (b[2] - b[0] >= 4 && b[3] - b[1] >= 4) props.onNoteChanged?.(drag.sel.id, { shape: 'rect', b });
    } else if (drag.kind === 'move') {
      const dx = Math.round(drag.to.x - drag.from.x);
      const dy = Math.round(drag.to.y - drag.from.y);
      if (dx !== 0 || dy !== 0) {
        props.onMoved(drag.sel, [
          drag.start[0] + dx,
          drag.start[1] + dy,
          drag.start[2] + dx,
          drag.start[3] + dy,
        ]);
      }
    } else if (drag.kind === 'resize') {
      const b = norm(drag.anchor, drag.to);
      if (b[2] - b[0] >= 4 && b[3] - b[1] >= 4) props.onMoved(drag.sel, b);
    }
    setDrag(null);
  };

  /** ドラッグ中は確定前の姿を描く (元データは書き換えない)。 */
  const previewBox = (sel: Selection): BBox | null => {
    if (!drag) return null;
    if (drag.kind === 'move' && drag.sel.id === sel.id && drag.sel.kind === sel.kind) {
      const dx = Math.round(drag.to.x - drag.from.x);
      const dy = Math.round(drag.to.y - drag.from.y);
      return [drag.start[0] + dx, drag.start[1] + dy, drag.start[2] + dx, drag.start[3] + dy];
    }
    if (drag.kind === 'resize' && drag.sel.id === sel.id && drag.sel.kind === sel.kind) {
      return norm(drag.anchor, drag.to);
    }
    return null;
  };

  /** ドラッグ中の多角形の注記の点 (移動・頂点の移動)。 */
  const previewPoints = (n: NoteAnnotation): NotePoint[] | null => {
    if (!drag || !n.points) return null;
    if (drag.kind === 'vertex' && drag.id === n.id) return movePoint(n.points, drag.index, drag.to);
    if (drag.kind === 'move' && drag.sel.kind === 'note' && drag.sel.id === n.id) {
      return translatePoints(n.points, Math.round(drag.to.x - drag.from.x), Math.round(drag.to.y - drag.from.y));
    }
    return null;
  };

  // 方眼の間隔は、そのコマの文字の大きさ (中央値) に合わせる。固定値だと
  // 資料ごとの字の大きさと無関係になり、目安として働かない。
  const gridStep = (() => {
    if (chars.length === 0) return Math.round(Math.min(width, height) / 20);
    const sizes = chars.map((c) => Math.max(c.b[2] - c.b[0], c.b[3] - c.b[1])).sort((a, b) => a - b);
    return Math.max(8, Math.round(sizes[Math.floor(sizes.length / 2)]));
  })();

  // 描く道具でカーソルが選択中の枠に乗っているときは、描かずに掴むことを見た目で示す。
  const hoverGrip = !drag && cursor ? drawToolGrip(cursor) : null;
  const stageCursor =
    tool === 'pan'
      ? 'grab'
      : tool === 'select'
        ? 'default'
        : tool === 'notePolygon'
          ? 'crosshair'
          : hoverGrip?.kind === 'corner'
            ? hoverGrip.cursor
            : hoverGrip?.kind === 'inside'
              ? 'move'
              : 'crosshair';

  const stroke = 1.4 / view.scale;
  // 枠の読み・名前は、拡大すると一緒に大きくする。字が無いコマ (花押だけなど) の gridStep は
  // 画像の 1/20 で字より大きいので、半分にして基準にする。
  const labelPx = labelScreenSize(chars.length === 0 ? gridStep / 2 : gridStep, view.scale);
  const fontSize = labelPx / view.scale;
  const halo = {
    paintOrder: 'stroke',
    stroke: 'rgba(255,255,255,0.85)',
    strokeWidth: (3 * (labelPx / LABEL_MIN_PX)) / view.scale,
  } as const;

  // 枠の名前。左上が同じ所に来る枠の名前が重ならないよう、置き場所を先に決める (editor/labelLayout.ts)。
  const kaoLabel = (k: KaoAnnotation) =>
    k.provenance === 'rejected' ? `✕ ${k.note ?? ''}` : (props.classNames?.[k.person] ?? k.person);
  const kaoBoxOf = (k: KaoAnnotation): BBox =>
    (selection?.kind === 'kao' && selection.id === k.id && previewBox({ kind: 'kao', id: k.id })) || k.b;
  const kaoLabelPos =
    props.showLabels && props.showKaos
      ? layoutLabels(
          kaos
            .filter((k) => !isHidden(k.id) && (k.person || k.note))
            .map((k) => ({ id: k.id, b: kaoBoxOf(k), text: kaoLabel(k) })),
          fontSize,
          3 / view.scale,
          stageSize
            ? [
                -view.tx / view.scale,
                -view.ty / view.scale,
                (stageSize.w - view.tx) / view.scale,
                (stageSize.h - view.ty) / view.scale,
              ]
            : undefined,
        )
      : null;

  return (
    <div
      className="editor-stage relative overflow-hidden bg-gray-800 dark:bg-black"
      ref={(el) => {
        containerRef.current = el;
        stageRef.current = el;
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setCursor(null)}
      style={{ cursor: stageCursor }}
    >
      <div
        className="absolute origin-top-left"
        style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` }}
      >
        {/* 画像は保存していないので、常に配信元 URL を直接表示する。
            表示だけなら CORS は不要 (ピクセルを読む時だけプロキシが要る)。 */}
        {/*
          原寸で描くこと。Tailwind の Preflight が `img { max-width: 100%; height: auto }`
          を当てるため、放っておくと**画像だけが親の幅に縮み**、原寸の viewBox を持つ
          SVG オーバーレイと重ならなくなる (実測で 0.467 倍に縮んでいた)。
          max-w-none と明示サイズで打ち消す。
        */}
        <img
          ref={imageRef}
          src={src}
          width={width}
          height={height}
          alt=""
          draggable={false}
          onLoad={props.onImageLoad}
          onError={() => {
            if (fallbackUrl && src !== fallbackUrl) setSrc(fallbackUrl);
          }}
          className="block max-w-none select-none"
          style={{ width, height, filter: props.imageFilter }}
        />
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="absolute inset-0 overflow-visible"
        >
          {props.showGrid &&
            (() => {
              const g = gridLines(width, height, gridStep, view.scale);
              const w = 1 / view.scale;
              return (
                <g stroke="var(--color-anno-selected)" strokeWidth={w} opacity={0.35}>
                  {g.xs.map((x) => <line key={`vx${x}`} x1={x} y1={0} x2={x} y2={height} />)}
                  {g.ys.map((y) => <line key={`hy${y}`} x1={0} y1={y} x2={width} y2={y} />)}
                </g>
              );
            })()}

          {/* 自由注記。字・花押より下に描く (注記は行全体など大きいことが多く、上に描くと字の枠を隠す)。
              紫の線と薄い塗りで、字 (青・緑) と花押 (橙) から見分ける。 */}
          {showNotes &&
            (notes ?? []).filter((n) => !isHidden(n.id)).map((n) => {
              const sel = selection?.kind === 'note' && selection.id === n.id;
              const common = {
                fill: sel ? 'rgba(147,51,234,0.22)' : 'rgba(147,51,234,0.07)',
                stroke: noteColor,
                strokeWidth: sel ? stroke * 2.5 : stroke * 1.6,
              };
              const title = noteTitles.get(n.id);
              if (n.shape === 'polygon' && n.points) {
                const pts = (sel && previewPoints(n)) || n.points;
                return (
                  <polygon key={n.id} points={svgPoints(pts)} opacity={isLocked(n.id) ? 0.55 : 1} {...common}>
                    {title && <title>{title}</title>}
                  </polygon>
                );
              }
              const b = (sel && previewBox({ kind: 'note', id: n.id })) || n.b;
              return (
                <rect
                  key={n.id}
                  x={b[0]}
                  y={b[1]}
                  width={b[2] - b[0]}
                  height={b[3] - b[1]}
                  opacity={isLocked(n.id) ? 0.55 : 1}
                  {...common}
                >
                  {title && <title>{title}</title>}
                </rect>
              );
            })}

          {props.showChars &&
            chars.filter((c) => !isHidden(c.id)).map((c) => {
              const sel = selection?.kind === 'char' && selection.id === c.id;
              const b = (sel && previewBox({ kind: 'char', id: c.id })) || c.b;
              const color = charColor(c);
              return (
                <g key={c.id} opacity={isLocked(c.id) ? 0.55 : 1}>
                  <rect
                    x={b[0]}
                    y={b[1]}
                    width={b[2] - b[0]}
                    height={b[3] - b[1]}
                    fill={sel ? 'rgba(74,154,167,0.22)' : 'transparent'}
                    stroke={sel ? 'var(--color-anno-selected)' : color}
                    strokeWidth={sel ? stroke * 2 : stroke}
                  />
                  {props.showLabels && c.text && (
                    <text
                      x={b[2] + 2 / view.scale}
                      y={b[1] + fontSize}
                      fontSize={fontSize}
                      fill={color}
                      style={halo}
                    >
                      {c.text}
                    </text>
                  )}
                </g>
              );
            })}

          {props.showKaos &&
            kaos.filter((k) => !isHidden(k.id)).map((k) => {
              const sel = selection?.kind === 'kao' && selection.id === k.id;
              const b = (sel && previewBox({ kind: 'kao', id: k.id })) || k.b;
              const color = kaoColor(k, props.classColors);
              return (
                <g key={k.id} opacity={isLocked(k.id) ? 0.55 : 1}>
                  <rect
                    x={b[0]}
                    y={b[1]}
                    width={b[2] - b[0]}
                    height={b[3] - b[1]}
                    fill={sel ? 'rgba(180,83,9,0.18)' : 'transparent'}
                    stroke={color}
                    strokeWidth={sel ? stroke * 2.5 : stroke * 1.8}
                    // 却下したものは破線。消さずに残しているのが一目で分かるように。
                    strokeDasharray={
                      k.provenance === 'rejected' ? `${6 / view.scale} ${4 / view.scale}` : undefined
                    }
                  />
                  {props.showLabels && (k.person || k.note) && (
                    <text
                      x={kaoLabelPos?.get(k.id)?.x ?? b[0]}
                      y={kaoLabelPos?.get(k.id)?.y ?? b[1] - 3 / view.scale}
                      fontSize={fontSize}
                      fill={color}
                      style={halo}
                    >
                      {kaoLabel(k)}
                    </text>
                  )}
                </g>
              );
            })}

          {/* 四隅のリサイズハンドル。どの角からでも伸縮できる。ロック中は出さない (C5)。 */}
          {/* 多角形の注記の頂点。最初の点 (4 点なら文字の左上) は白抜きで示す。 */}
          {selPolygon?.points &&
            !readOnly &&
            !isLocked(selPolygon.id) &&
            (previewPoints(selPolygon) ?? selPolygon.points).map((pt, i) => (
              <circle
                key={`v${i}`}
                cx={pt[0]}
                cy={pt[1]}
                r={(i === 0 ? HANDLE * 1.3 : HANDLE) / view.scale}
                fill={i === 0 ? '#fff' : noteColor}
                stroke={i === 0 ? noteColor : '#fff'}
                strokeWidth={stroke * (i === 0 ? 2 : 1)}
                style={{ cursor: 'move' }}
              />
            ))}

          {selection &&
            !readOnly &&
            !selPolygon &&
            !isLocked(selection.id) &&
            (() => {
              const b = previewBox(selection) ?? boxOf(selection);
              if (!b) return null;
              const r = HANDLE / view.scale;
              return corners(b).map((c) => (
                <rect
                  key={`${c.x},${c.y}`}
                  x={c.x - r}
                  y={c.y - r}
                  width={r * 2}
                  height={r * 2}
                  fill="var(--color-anno-selected)"
                  stroke="#fff"
                  strokeWidth={stroke}
                  style={{ cursor: c.cursor }}
                />
              ));
            })()}

          {/*
            十字ガイド。矩形を描いている / 伸縮している間と、描画ツールを持って
            いる間に出す。**動いている点**に線を引くので、離れた場所の縁に合わせられる。
            選択ツールで眺めているだけの時は邪魔なので出さない。
          */}
          {(() => {
            const active =
              drag?.kind === 'draw' || drag?.kind === 'resize'
                ? drag.to
                : !drag && !hoverGrip && (drawKindOf(tool) || tool === 'notePolygon')
                  ? cursor
                  : null;
            if (!active || readOnly) return null;
            const x = Math.round(active.x);
            const y = Math.round(active.y);
            return (
              <g
                stroke="var(--color-anno-selected)"
                strokeWidth={1 / view.scale}
                strokeDasharray={`${5 / view.scale} ${4 / view.scale}`}
                opacity={0.9}
                pointerEvents="none"
              >
                <line x1={x} y1={0} x2={x} y2={height} />
                <line x1={0} y1={y} x2={width} y2={y} />
              </g>
            );
          })()}

          {/* 描画中の矩形 */}
          {drag?.kind === 'draw' &&
            (() => {
              const b = norm(drag.from, drag.to);
              return (
                <rect
                  x={b[0]}
                  y={b[1]}
                  width={b[2] - b[0]}
                  height={b[3] - b[1]}
                  fill="rgba(74,154,167,0.2)"
                  stroke="var(--color-anno-selected)"
                  strokeWidth={stroke * 2}
                />
              );
            })()}
          {/* 描きかけの多角形。最後の点からカーソルまでを破線で結ぶ。 */}
          {poly &&
            (() => {
              const r = HANDLE / view.scale;
              const pts = cursor ? [...poly, [cursor.x, cursor.y] as NotePoint] : poly;
              const nearFirst = !!cursor && poly.length >= 3 && vertexAt([poly[0]], cursor, (HANDLE * 2) / view.scale) === 0;
              return (
                <g pointerEvents="none">
                  <polygon points={svgPoints(pts)} fill="rgba(147,51,234,0.12)" stroke="none" />
                  <polyline points={svgPoints(pts)} fill="none" stroke={noteColor} strokeWidth={stroke * 2} strokeDasharray={`${5 / view.scale} ${3 / view.scale}`} />
                  {poly.map((pt, i) => (
                    <circle
                      key={i}
                      cx={pt[0]}
                      cy={pt[1]}
                      r={i === 0 && nearFirst ? r * 1.8 : i === 0 ? r * 1.3 : r}
                      fill={i === 0 ? '#fff' : noteColor}
                      stroke={i === 0 ? noteColor : '#fff'}
                      strokeWidth={stroke}
                    />
                  ))}
                </g>
              );
            })()}

          {props.focusBox && (
            <rect
              x={props.focusBox[0]}
              y={props.focusBox[1]}
              width={props.focusBox[2] - props.focusBox[0]}
              height={props.focusBox[3] - props.focusBox[1]}
              fill="none"
              stroke="#facc15"
              strokeWidth={stroke * 2}
              pointerEvents="none"
            />
          )}
        </svg>
      </div>
      {props.inferenceRun && props.overlayLabels && (
        <InferenceOverlay
          key={props.inferenceRunKey}
          run={props.inferenceRun}
          view={view}
          width={width}
          height={height}
          imageRef={imageRef}
          labels={props.overlayLabels}
          onEnd={props.onOverlayEnd}
        />
      )}
    </div>
  );
}
