'use client';

/**
 * コマ画像の一部 (文字・花押の矩形) だけを表示する。
 *
 * 検索結果は 1 画面に何百件も並ぶ。取り方が 2 通りある:
 *
 *   1. IIIF Image API の画像なら、**配信側に切り出してもらう** (`iiifRegionUrl`)。
 *      1 件あたり数 KB で済む。
 *   2. そうでなければ原寸画像を読んで CSS でずらす。**画像 1 枚は 1 回しか
 *      ダウンロードされない**ので、同じコマから何十件出ても転送量は 1 枚分。
 *
 * 推論と違って画素を読まないので、ここでは CORS は問題にならない
 * (画像プロキシを通す必要がない)。
 */

import { useEffect, useState } from 'react';

import { iiifFullWidth, iiifRegionUrl } from '@/inference/iiif';
import { displayImageUrl } from '@/inference/image';
import type { BBox } from '@/storage/types';

export function ShapeCrop({
  imageUrl,
  imageWidth,
  imageHeight,
  b,
  size = 96,
  tight = false,
  alt = '',
}: {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  b: BBox;
  /** 表示する正方形の一辺 (px) */
  size?: number;
  /** 正方形にせず、矩形の形のまま長い辺を size にする (細長い行を大きく見せるとき) */
  tight?: boolean;
  alt?: string;
}) {
  // IIIF のつもりで組み立てた URL が実は取れないこともある (info.json は
  // あるが領域指定に対応しない等)。その時は原寸を CSS で切り出す方に落ちる。
  const [regionFailed, setRegionFailed] = useState(false);
  // 配信側の原寸の幅。枠の座標 (取り込んだ画像の画素) を原寸の画素に直すのに使う。
  // undefined = 問い合わせ中、null = 分からない (倍率 1 で扱う)。
  const fullWidth = useIiifFullWidth(imageUrl);
  const scale = fullWidth && imageWidth > 0 ? fullWidth / imageWidth : 1;
  const region =
    regionFailed || fullWidth === undefined ? null : iiifRegionUrl(imageUrl, b, size * 2, scale);
  // 問い合わせ中は何も出さない。原寸を CSS で切り出す方に落とすと、数百件分の原寸画像を読みに行くため。
  const waiting = !regionFailed && fullWidth === undefined;

  const w = Math.max(1, b[2] - b[0]);
  const h = Math.max(1, b[3] - b[1]);
  const fit = size / Math.max(w, h);

  return (
    <div
      className="relative flex items-center justify-center overflow-hidden bg-neutral-100 dark:bg-neutral-900"
      style={tight ? { width: w * fit, height: h * fit } : { width: size, height: size }}
    >
      {/*
        **矩形の外側を見せないこと。** 枠は正方形だが bbox は普通そうではないので、
        余った側に隣の文字が覗くと「検出された範囲」を誤って良く見せてしまう。
        矩形が少しずれていても、見えている文脈のせいで正しく見えてしまうため、
        確認作業の判断を誤らせる。内側に bbox ちょうどの枠を置いてそこで切る。
      */}
      <div
        className="relative overflow-hidden"
        style={{ width: w * fit, height: h * fit }}
      >
        {waiting ? null : region ? (
          <img
            src={region}
            alt={alt}
            loading="lazy"
            onError={() => setRegionFailed(true)}
            style={{ width: w * fit, height: h * fit, maxWidth: 'none' }}
          />
        ) : (
          // For a very large canvas, crop from the scaled-down whole image instead of the
          // full image (which can be gigabytes). Ordinary images are unchanged.
          <img
            src={displayImageUrl(imageUrl, { width: imageWidth, height: imageHeight })}
            alt={alt}
            loading="lazy"
            style={{
              position: 'absolute',
              maxWidth: 'none',
              width: imageWidth * fit,
              height: imageHeight * fit,
              left: -b[0] * fit,
              top: -b[1] * fit,
            }}
          />
        )}
      </div>
    </div>
  );
}

/** IIIF の画像なら info.json の原寸の幅 (IIIF でなければすぐ null)。 */
function useIiifFullWidth(imageUrl: string): number | null | undefined {
  const [state, setState] = useState<{ url: string; w: number | null } | null>(null);
  useEffect(() => {
    let alive = true;
    iiifFullWidth(imageUrl).then((w) => {
      if (alive) setState({ url: imageUrl, w });
    });
    return () => {
      alive = false;
    };
  }, [imageUrl]);
  return state && state.url === imageUrl ? state.w : undefined;
}
