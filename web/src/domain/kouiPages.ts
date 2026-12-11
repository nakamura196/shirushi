/**
 * Koui review: open a page of the printed book by its page number, for apparatus items continued with 【續N頁】.
 *
 * The continuation pages are not canvases of the project (they gather the run-on items of many pages at the end of a
 * chapter, so no row belongs to them). Their image is computed instead. In 校異源氏物語 on NDL Digital Collections each
 * frame (`.../R0000082/...`) holds two pages: the even page is the right half and the odd page the left half, so
 * frame = page // 2 + c within a volume (checked on all 1,812 pages and the 20 continuation halves,
 * koui-apparatus docs/notes/pilot.md 2026-12-10). c is read from a canvas of the same volume, so no table is needed.
 */

/** A canvas whose label carries its page number ("p.1375") and whose image is an NDL frame region. */
export interface PageRef {
  label: string;
  imageUrl: string;
  width: number;
  height: number;
}

export interface PageImage {
  page: number;
  label: string;
  imageUrl: string;
  width: number;
}

/** The page number in a label such as "p.1375" (the last run of digits), or null. */
export function pageNumber(label: string): number | null {
  const m = label.match(/(\d+)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

const FRAME = /^(.*\/R)(\d{7})(\/.*)$/;

/**
 * The image of page `page`, from canvases of the same volume (the current page and its neighbours).
 * Uses one with the same parity, so its region (right or left half) and size carry over; only the frame changes.
 * null when none of `refs` has a page number, an NDL frame and the same parity.
 */
export function pageImage(refs: readonly PageRef[], page: number): PageImage | null {
  if (!Number.isInteger(page) || page <= 0) return null;
  for (const r of refs) {
    const p = pageNumber(r.label);
    const m = r.imageUrl.match(FRAME);
    if (p === null || !m || p % 2 !== page % 2) continue;
    const frame = Number(m[2]) + (Math.floor(page / 2) - Math.floor(p / 2));
    if (frame <= 0) return null;
    return { page, label: `p.${page}`, imageUrl: `${m[1]}${String(frame).padStart(7, '0')}${m[3]}`, width: r.width };
  }
  return null;
}

const KANJI: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/**
 * A page number as typed: "1376", "１３７６", "一三七六" (as printed in 【續一三七六頁】), or the whole "【續一三七六頁】".
 * Kanji are read digit by digit (the apparatus prints page numbers that way, not 千三百七十六). null otherwise.
 */
export function parsePageNumber(input: string): number | null {
  const s = input
    .trim()
    .replace(/^【?續?/, '')
    .replace(/頁?】?$/, '')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[〇零一二三四五六七八九]/g, (d) => String(KANJI[d]));
  if (!/^\d{1,5}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** How far ahead a continuation page may be. Measured: at most 71 pages (p.1600 -> p.1671); this leaves room. */
export const MAX_CONTINUATION_GAP = 200;

/** Why `to` cannot be the continuation page of `from`, or null when it can. */
export function continuationProblem(from: number | null, to: number): string | null {
  if (from === null) return null;
  if (to <= from) return `続きの頁は、この頁（p.${from}）より後ろの頁です`;
  if (to - from > MAX_CONTINUATION_GAP) return `p.${to} は、この頁から ${to - from} 頁先です。番号を確かめてください`;
  return null;
}
