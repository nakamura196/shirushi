'use client';

/**
 * コマ画像のパン / ズーム。
 *
 * 画面座標と画像座標の変換をここに集約する。注記の座標は原寸ピクセルで保存しているので、
 * 「画面で掴んだ点が画像のどこか」を間違えると全部ずれる。変換は必ずこのフックを通す。
 */
import { useCallback, useRef, useState } from "react";

export interface View {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 20;

/**
 * 枠の周りに余白を付けた矩形。余白は枠の長い辺と同じだけ取る (枠が画面の 1/3 ほどになる)。
 * 余白が無いと、枠の縁が正しいか (柱の上下を切っていないか) を周りと比べられない。
 * 2 画面の拡大側 (fitBox) と、写真全体の側に出す「いま拡大している範囲」の印で共有する。
 */
export function paddedBox(box: [number, number, number, number]): [number, number, number, number] {
  const pad = Math.max(1, box[2] - box[0], box[3] - box[1]);
  return [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
}

export function useImageView() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 });

  /** 画面座標 (clientX/Y) → 画像の原寸ピクセル座標 */
  const toImage = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const el = containerRef.current;
      if (!el) return { x: 0, y: 0 };
      const r = el.getBoundingClientRect();
      return {
        x: (clientX - r.left - view.tx) / view.scale,
        y: (clientY - r.top - view.ty) / view.scale,
      };
    },
    [view],
  );

  /** コマ全体が収まるように合わせる */
  const fit = useCallback((imgW: number, imgH: number) => {
    const el = containerRef.current;
    if (!el || !imgW || !imgH) return;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / imgW, r.height / imgH) * 0.96;
    setView({
      scale,
      tx: (r.width - imgW * scale) / 2,
      ty: (r.height - imgH * scale) / 2,
    });
  }, []);

  /** カーソル位置を固定してズームする (拡大しても見ている場所が逃げない) */
  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const k = scale / v.scale;
      const px = clientX - r.left;
      const py = clientY - r.top;
      return { scale, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k };
    });
  }, []);

  const panBy = useCallback((dx: number, dy: number) => {
    setView((v) => ({ ...v, tx: v.tx + dx, ty: v.ty + dy }));
  }, []);

  /** 指定した画像座標の矩形が画面中央に来るように寄せる */
  const centerOn = useCallback((box: [number, number, number, number]) => {
    const el = containerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView((v) => {
      const cx = (box[0] + box[2]) / 2;
      const cy = (box[1] + box[3]) / 2;
      return { ...v, tx: r.width / 2 - cx * v.scale, ty: r.height / 2 - cy * v.scale };
    });
  }, []);

  /**
   * 指定した矩形を、周りに余白 (paddedBox) を付けて画面いっぱいに拡大する。
   * 画像の大きさを渡すと、**写真全体が収まる大きさより小さくはしない。** 写真の高さいっぱいの
   * 枠 (ミナレットなど) は余白を付けると写真より大きくなり、拡大のはずが全体より小さく
   * 出ていた (2026-09-29)。
   */
  const fitBox = useCallback((box: [number, number, number, number], imgW?: number, imgH?: number) => {
    const el = containerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const p = paddedBox(box);
    const fitScale = Math.min(r.width / (p[2] - p[0]), r.height / (p[3] - p[1]));
    const floor = imgW && imgH ? Math.min(r.width / imgW, r.height / imgH) * 0.96 : 0;
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, fitScale, floor));
    const cx = (box[0] + box[2]) / 2;
    const cy = (box[1] + box[3]) / 2;
    setView({ scale, tx: r.width / 2 - cx * scale, ty: r.height / 2 - cy * scale });
  }, []);

  return { containerRef, view, setView, toImage, fit, zoomAt, panBy, centerOn, fitBox };
}
