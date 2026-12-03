'use client';

/**
 * 校異の確認画面の紙面。OpenSeadragon で拡大縮小・移動し、行ごとの枠を重ねる。
 *
 * - 座標: 枠は canvas の画素 (BBox)。OpenSeadragon の「viewport 座標」は画像の幅を 1 とするので、canvas の幅で割る
 *   （画像が縮小版で届いても枠がずれない）
 * - 枠を押す: 枠そのものではなく、押した点を画素に直して当たる枠を探す（ドラッグと区別するため quick のときだけ）
 * - 画像が開けなければ、画像プロキシ経由で 1 回だけ開き直す
 */

import { useEffect, useRef, useState } from 'react';
import type OpenSeadragon from 'openseadragon';

import type { BBox } from '@/storage/types';

export interface ViewerBox {
  id: string;
  b: BBox;
  /**
   * 項目が次の行（段）へ続くときの、行ごとの枠。紙面の版面から求めた位置 (attrs「位置」)。
   * 無ければ b の 1 枠だけを描く。
   */
  parts?: BBox[];
  /** k-box に足すクラス（状態・選択）。 */
  cls: string;
  label: string;
}

const partsOf = (bx: ViewerBox): BBox[] => (bx.parts && bx.parts.length > 0 ? bx.parts : [bx.b]);

export interface ViewerApi {
  zoomBy(f: number): void;
  home(): void;
}

interface Props {
  imageUrl: string;
  fallbackUrl: string | null;
  width: number;
  alt: string;
  boxes: ViewerBox[];
  /** 選んでいる枠の番号（boxes の中での位置ではなく、行の番号）。枠の無い行なら -1。 */
  sel: number;
  /** 選んだ行の枠へ紙面を動かすか。座標がずれていることがあるので、切れるようにする (2026-11-29) */
  /** 行の番号 → 枠。枠の無い行は入れない。 */
  rowOf: number[];
  onPick: (row: number) => void;
  apiRef: { current: ViewerApi | null };
  /** 枠を隠す（紙面の字が枠に隠れて読みにくいとき）。隠しても、押した所の行は選べる。 */
  hideBoxes: boolean;
}

export function KouiViewer({ imageUrl, fallbackUrl, width, alt, boxes, sel, rowOf, onPick, apiRef, hideBoxes }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<OpenSeadragon.Viewer | null>(null);
  const osd = useRef<typeof OpenSeadragon | null>(null);
  const els = useRef(new Map<string, HTMLDivElement[]>());
  const [opened, setOpened] = useState(0);
  const [failed, setFailed] = useState(false);

  // 最新の値を、OpenSeadragon に渡した関数から読めるようにする。
  const live = useRef({ boxes, rowOf, onPick });
  useEffect(() => {
    live.current = { boxes, rowOf, onPick };
  });

  useEffect(() => {
    let v: OpenSeadragon.Viewer | null = null;
    let cancelled = false;
    const map = els.current;
    void import('openseadragon').then(({ default: OSD }) => {
      if (cancelled || !host.current) return;
      osd.current = OSD;
      const vv = OSD({
        element: host.current,
        tileSources: { type: 'image', url: imageUrl },
        drawer: 'canvas',
        crossOriginPolicy: false,
        showNavigationControl: false,
        gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true, scrollToZoom: true },
        gestureSettingsTouch: { clickToZoom: false, dblClickToZoom: true, pinchToZoom: true },
        visibilityRatio: 0.3,
        minZoomImageRatio: 0.4,
        maxZoomPixelRatio: 3,
        animationTime: 0.45,
        zoomPerScroll: 1.25,
      });
      v = vv;
      viewer.current = vv;
      let retried = false;
      vv.addHandler('open-failed', () => {
        if (!retried && fallbackUrl) {
          retried = true;
          // 型の定義は { type: 'image' } を書けないが、OpenSeadragon は 1 枚の画像としてこれを受け付ける。
          vv.open({ type: 'image', url: fallbackUrl } as unknown as OpenSeadragon.TileSourceSpecifier);
        } else {
          setFailed(true);
        }
      });
      vv.addHandler('open', () => {
        // 開き直すと重ねた物は消えるので、開くたびに置き直す。
        map.clear();
        for (const bx of live.current.boxes) {
          const ds = partsOf(bx).map(([x1, y1, x2, y2]) => {
            const d = document.createElement('div');
            d.className = `k-box ${bx.cls}`;
            d.title = bx.label;
            vv.addOverlay({ element: d, location: new OSD.Rect(x1 / width, y1 / width, (x2 - x1) / width, (y2 - y1) / width) });
            return d;
          });
          map.set(bx.id, ds);
        }
        // 最初は幅に合わせる。頁全体を高さに収めると校異欄の小さな字が読めないため。
        vv.viewport.fitHorizontally(true);
        setFailed(false);
        setOpened((n) => n + 1);
      });
      vv.addHandler('canvas-click', (e) => {
        if (!e.quick) return;
        const p = vv.viewport.viewerElementToViewportCoordinates(e.position);
        const x = p.x * width;
        const y = p.y * width;
        const { boxes: bs, rowOf: ro, onPick: pick } = live.current;
        let best = -1;
        let area = Infinity;
        bs.forEach((bx, k) => {
          for (const [x1, y1, x2, y2] of partsOf(bx)) {
            const a = (x2 - x1) * (y2 - y1);
            if (x >= x1 && x <= x2 && y >= y1 && y <= y2 && a < area) {
              best = k;
              area = a;
            }
          }
        });
        if (best >= 0) pick(ro[best]);
      });
      apiRef.current = {
        zoomBy: (f) => {
          vv.viewport.zoomBy(f);
          vv.viewport.applyConstraints();
        },
        home: () => vv.viewport.fitHorizontally(),
      };
    });
    return () => {
      cancelled = true;
      apiRef.current = null;
      viewer.current = null;
      map.clear();
      v?.destroy();
    };
  }, [imageUrl, fallbackUrl, width, apiRef]);

  // 状態と選択の色を、重ねた枠に映す。
  useEffect(() => {
    for (const bx of boxes) {
      for (const d of els.current.get(bx.id) ?? []) d.className = `k-box ${bx.cls}`;
    }
  }, [boxes, opened]);

  // 選んだ行の枠へ寄せる。今の倍率のまま中心へ動かし、枠が画面より大きければ収まるまで引く。
  useEffect(() => {
    const v = viewer.current;
    const OSD = osd.current;
    const k = rowOf.indexOf(sel);
    if (!v || !OSD || !opened || k < 0) return;
    // 続きの行があっても、寄せるのは項目の書き出し（最初の枠）。そこから読み始めるため。
    const [x1, y1, x2, y2] = partsOf(boxes[k])[0];
    const r = { x: x1 / width, y: y1 / width, w: (x2 - x1) / width, h: (y2 - y1) / width };
    const view = v.viewport.getBounds();
    const pad = 1.15;
    if (r.w * pad > view.width) {
      const w = r.w * pad;
      const h = (w * view.height) / view.width;
      v.viewport.fitBounds(new OSD.Rect(r.x + r.w / 2 - w / 2, r.y - (h - Math.min(r.h, h / pad)) / 2, w, h));
      return;
    }
    // 縦に長い枠は、上端が見えるように寄せる（校異の行は上から読む）。
    const cy = r.y + Math.min(r.h, view.height / pad) / 2;
    v.viewport.panTo(new OSD.Point(r.x + r.w / 2, cy));
    // boxes は描くたびに作り直されるので、選択が変わったときと開いたときだけ寄せる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, opened, width]);

  return (
    <>
      <div className={`k-osd ${hideBoxes ? 'k-hide-boxes' : ''}`} ref={host} role="img" aria-label={alt} />
      {failed && <p className="k-osd-fail">紙面の画像を開けませんでした。<span className="k-wide-only">通信を確かめて、</span>頁を開き直してください。</p>}
    </>
  );
}
