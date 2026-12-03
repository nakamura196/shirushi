'use client';

/**
 * 切り出し 1 件を「押せるカード」にしたもの。
 *
 * 検索結果のグリッドと、コマのギャラリーが同じ形を並べる。どちらも
 * 「切り出し + その下に短い見出し + 押すとエディタの該当箇所へ飛ぶ」で、
 * 別々に組むと**幅の合わせ方 (見出しの幅は切り出しの一辺に揃える) を
 * 片方だけ直して崩す**ので 1 つにまとめてある。
 *
 * 見出しの中身は使う側で違う (検索はコマ名と出所、ギャラリーは読みそのもの) ので
 * `children` に任せる。ここが持つのは**枠・大きさ・リンク**だけ。
 *
 * 横並び (切り出しの右に文脈を置く語句検索) はこの形に入らないので、
 * そちらは `ShapeCrop` を直に使う。無理に 1 つへ寄せない。
 */

import type { ReactNode } from 'react';

import { ShapeCrop } from '@/components/ShapeCrop';
import { Link } from '@/i18n/routing';
import type { BBox } from '@/storage/types';

const BASE =
  'block overflow-hidden rounded-md hover:border-brand-500 dark:hover:border-brand-500';

export function ShapeCard({
  href,
  imageUrl,
  imageWidth,
  imageHeight,
  b,
  size = 96,
  alt = '',
  title,
  /** 枠。既定は控えめな線。出所で色を変えたい時に差し替える */
  borderClass = 'border border-neutral-200 dark:border-neutral-800',
  children,
}: {
  href: string;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  b: BBox;
  size?: number;
  alt?: string;
  title?: string;
  borderClass?: string;
  /** 切り出しの下に置く見出し。幅は size に揃う */
  children?: ReactNode;
}) {
  return (
    <Link href={href} title={title} className={`${BASE} ${borderClass}`}>
      <ShapeCrop
        imageUrl={imageUrl}
        imageWidth={imageWidth}
        imageHeight={imageHeight}
        b={b}
        size={size}
        alt={alt}
      />
      {children && (
        <div
          className="border-t border-neutral-200 px-1 py-0.5 dark:border-neutral-800"
          style={{ width: size }}
        >
          {children}
        </div>
      )}
    </Link>
  );
}
