/**
 * 表示だけの明るさ・コントラスト調整 (CVAT の Image adjustment, docs/WHY_NOT_CVAT.md §3 C4)。
 *
 * **CSS フィルタで <img> の見た目だけを変える。** ブラウザ内推論 (`inference/image.ts`
 * の `loadBitmap`) は、この <img> 要素とは別に画像を fetch して自前の canvas に描き直すので、
 * ここで変えた見た目は推論に渡す画素に一切影響しない。薄い墨や褪色した紙で、字と地の
 * コントラストが低い史料に効く。
 *
 * 設定はブラウザごとに覚える (`localStorage`)。コマごとではなく全体で 1 組 —
 * 同じ史料群を続けて見ることが多く、コマが変わるたびに調整し直す手間を避けるため。
 */

export interface ImageAdjustSettings {
  /** % 単位。100 が既定 (無調整)。 */
  brightness: number;
  /** % 単位。100 が既定 (無調整)。 */
  contrast: number;
  /** 白黒反転。裏写り・薄い朱などを見る時に効く。 */
  invert: boolean;
}

export const DEFAULT_IMAGE_ADJUST: ImageAdjustSettings = {
  brightness: 100,
  contrast: 100,
  invert: false,
};

export const IMAGE_ADJUST_RANGE = { min: 50, max: 200 } as const;

/** スライダーの範囲外の値が来ても壊れないようにする。localStorage の中身は信用しない。 */
export function clampAdjust(s: Partial<ImageAdjustSettings>): ImageAdjustSettings {
  const clamp = (n: unknown, fallback: number) =>
    typeof n === 'number' && isFinite(n)
      ? Math.min(IMAGE_ADJUST_RANGE.max, Math.max(IMAGE_ADJUST_RANGE.min, Math.round(n)))
      : fallback;
  return {
    brightness: clamp(s.brightness, DEFAULT_IMAGE_ADJUST.brightness),
    contrast: clamp(s.contrast, DEFAULT_IMAGE_ADJUST.contrast),
    invert: s.invert === true,
  };
}

/** そのまま <img> の style.filter に渡せる文字列。 */
export function cssFilterOf(s: ImageAdjustSettings): string {
  const parts = [`brightness(${s.brightness}%)`, `contrast(${s.contrast}%)`];
  if (s.invert) parts.push('invert(1)');
  return parts.join(' ');
}

export const isDefaultAdjust = (s: ImageAdjustSettings): boolean =>
  s.brightness === DEFAULT_IMAGE_ADJUST.brightness &&
  s.contrast === DEFAULT_IMAGE_ADJUST.contrast &&
  !s.invert;

const LS_KEY = 'shiryo-studio:image-adjust';

export function loadImageAdjust(): ImageAdjustSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_IMAGE_ADJUST };
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (raw) return clampAdjust({ ...DEFAULT_IMAGE_ADJUST, ...(JSON.parse(raw) as Partial<ImageAdjustSettings>) });
  } catch {
    /* プライベートモードなどで localStorage が使えない場合は無調整で続ける */
  }
  return { ...DEFAULT_IMAGE_ADJUST };
}

export function saveImageAdjust(s: ImageAdjustSettings): void {
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
