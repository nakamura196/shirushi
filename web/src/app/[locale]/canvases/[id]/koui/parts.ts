import type { BBox } from '@/storage/types';

/**
 * attrs「位置」: 版面から求めた項目の位置。行（段）ごとの枠を空白で区切る ("x1,y1,x2,y2 x1,y1,x2,y2")。
 * koui-apparatus の review/layout/ が書く。読めない値は無視して b の 1 枠に戻す。
 */
export function partsFrom(v: string | undefined): BBox[] {
  if (!v) return [];
  const out: BBox[] = [];
  for (const s of v.trim().split(/\s+/)) {
    const n = s.split(',').map(Number);
    if (n.length !== 4 || n.some((x) => !Number.isFinite(x)) || n[2] <= n[0] || n[3] <= n[1]) return [];
    out.push([n[0], n[1], n[2], n[3]]);
  }
  return out;
}
