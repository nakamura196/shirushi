/**
 * 編集画面の右の列の幅。320px 固定では、種類の選択・却下理由・コメントが詰まって
 * 読みにくかった (2026-09-28)。
 *
 * 最初は右の列の上に「狭い／標準／広い」のボタンを置いたが、列の中身より上に
 * 並んで場所を取り、幅を変えるという操作と置き場所も結びつかなかった。
 * **写真と右の列の境目をつまんで動かす**形にした (2026-09-28)。ダブルクリックで既定に戻る。
 * 選んだ幅はブラウザに覚える。
 */
export const PANEL_KEY = 'shiryo-studio:editor-panel-width';
export const PANEL_DEFAULT = 320;
export const PANEL_MIN = 280;
export const PANEL_MAX = 720;

/** 以前の 3 段階の番号 (0/1/2) で覚えてあった値の読み替え先 */
const LEGACY_STEPS = [320, 416, 544];

export function clampPanelWidth(px: number): number {
  return Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, px)));
}

/** 覚えてあった値を幅 (px) に直す。読めない値は既定にする。 */
export function parsePanelWidth(raw: string | null): number {
  if (raw === null || raw.trim() === '') return PANEL_DEFAULT;
  const v = Number(raw);
  if (!Number.isFinite(v)) return PANEL_DEFAULT;
  if (Number.isInteger(v) && v >= 0 && v < LEGACY_STEPS.length) return LEGACY_STEPS[v];
  return clampPanelWidth(v);
}

// 覚えた幅を読む小さな置き場 (useSyncExternalStore 用)。サーバの描画では既定を返し、
// 食い違いを起こさない。保存できないブラウザでも、その場の幅は panelMem で効かせる。
let panelMem: number | null = null;
const listeners = new Set<() => void>();

export function readPanelWidth(): number {
  if (panelMem !== null) return panelMem;
  try {
    return parsePanelWidth(localStorage.getItem(PANEL_KEY));
  } catch {
    return PANEL_DEFAULT;
  }
}

export function subscribePanelWidth(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * 幅を変える。ドラッグ中は `save = false` で画面だけ動かし、離したときに覚える
 * (動かしている間ずっと書き込まない)。
 */
export function setPanelWidth(px: number, save = true) {
  panelMem = clampPanelWidth(px);
  if (save) {
    try {
      localStorage.setItem(PANEL_KEY, String(panelMem));
    } catch {
      // 覚えられなくても、その場の幅は変わる。
    }
  }
  listeners.forEach((cb) => cb());
}
