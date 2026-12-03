/**
 * 書き出しの形式（`exportProfile.ts`）に沿って、表の行を作る純関数。
 *
 * ブラウザ（Excel の組み立て）とサーバ（`/export/rows`）が**同じ関数**を使う。
 * 入力は書き出し API (`/projects/{id}/export?meta=1`) の 1 コマ分そのもの。
 *
 * 値を探す順（`field`）は、1 件（字・領域）→ 画像（コマ）→ 史料 → 項目の既定値。
 * 上の段の値が空（空白だけ）なら、次の段を見る。
 */

import type { ExportProfile, ExportSource, ExportUnit } from './exportProfile';
import type { FieldDef, FieldLevel, ProjectFields } from './fields';
import type { MetadataEntry, MetadataLink } from './metadata';
import type { CharExportRow, KaoExportRow } from './origin';

/** 書き出し 1 コマ分（`meta=1` 付き）。 */
export interface ExportPageItem {
  canvasId: string;
  imageUrl: string;
  label: string;
  width: number;
  height: number;
  /**
   * IIIF 配信の原寸 (info.json)。枠の座標は width × height の画素なので、IIIF の領域指定では
   * iiifWidth / width を掛ける。無い (古い書き出し・IIIF でない) ときは倍率 1。
   */
  iiifWidth?: number | null;
  iiifHeight?: number | null;
  iiifCanvasId: string | null;
  chars: CharExportRow[];
  kaos: KaoExportRow[];
  sourceId?: string;
  /** 史料の中での画像の並び順 */
  sortOrder?: number;
  metadata?: MetadataEntry[];
  links?: MetadataLink[];
}

export interface ExportSourceInfo {
  title: string;
  /** 史料の並び順（プロジェクトの史料一覧と同じ） */
  sortOrder?: number;
  metadata: MetadataEntry[];
  links: MetadataLink[];
}

/** 親字 → [音読み, 訓読み, 大漢和コード]。`scripts/build_unihan_jiten.py` が作る表。 */
export type ReadingTable = Record<string, [string, string, string]>;

const READING_INDEX = { onyomi: 0, kunyomi: 1, daikanwa: 2 } as const;

/** 1 つのセル。座標・スコアなどだけ数値で、ほかは文字列（文字コードを Excel に数値と取り違えさせない）。 */
export type ExportCell = string | number;

/** この形式が Unihan の表（音読み・訓読み・大漢和）を要るか。要るときだけ表を読み込む。 */
export const needsReadings = (p: ExportProfile): boolean =>
  p.columns.some((c) => c.source.some((s) => s.type === 'onyomi' || s.type === 'kunyomi' || s.type === 'daikanwa'));

/** 1 字だけのときに、その字の符号位置を 16 進の大文字で（`82E5`）。 */
export function charCode(text: string): string {
  const cps = [...text];
  return cps.length === 1 ? cps[0].codePointAt(0)!.toString(16).toUpperCase() : '';
}

/** 項目の既定値。1 件の段 → 画像 → 史料の定義の順に、同じ項目名の最初のもの。 */
function defaults(fields: ProjectFields | null, itemLevel: FieldLevel): Map<string, string> {
  const out = new Map<string, string>();
  if (!fields) return out;
  for (const level of [itemLevel, 'canvas', 'source'] as const) {
    for (const d of (fields[level] ?? []) as FieldDef[]) {
      if (d.default !== null && d.default !== '' && !out.has(d.label)) out.set(d.label, d.default);
    }
  }
  return out;
}

const lookup = (entries: readonly MetadataEntry[] | undefined, label: string): string => {
  for (const e of entries ?? []) if (e.label === label && e.value.trim() !== '') return e.value;
  return '';
};

/**
 * 枠の座標 (取り込んだ画像の画素) を、IIIF 配信の原寸の画素に換える倍率 [横, 縦]。
 *
 * **`full/full` でも原寸が返るとは限らない。** 史料編纂所の配信は原寸 7360 画素を 5000 画素で返すので、
 * 取り込んだ幅 (5000) の座標をそのまま領域指定に使うと約 1.47 倍ずれる (2026-11-13 に発覚)。
 * 原寸が分からないときは [1, 1] (これまでどおり)。
 */
export function iiifScale(canvas: Pick<ExportPageItem, 'width' | 'height' | 'iiifWidth' | 'iiifHeight'>): [number, number] {
  const sx = canvas.iiifWidth && canvas.width > 0 ? canvas.iiifWidth / canvas.width : 1;
  // 高さが無ければ横と同じ倍率 (縮めるときは縦横比を保つため)
  const sy = canvas.iiifHeight && canvas.height > 0 ? canvas.iiifHeight / canvas.height : sx;
  return [sx, sy];
}

/** 枠を IIIF の原寸の画素の [x, y, w, h] (整数) にする。 */
export function iiifXywh(
  b: readonly [number, number, number, number],
  scale: readonly [number, number] = [1, 1],
): [number, number, number, number] {
  const [sx, sy] = scale;
  const x = Math.max(0, Math.round(b[0] * sx));
  const y = Math.max(0, Math.round(b[1] * sy));
  const w = Math.max(1, Math.round(b[2] * sx) - x);
  const h = Math.max(1, Math.round(b[3] * sy) - y);
  return [x, y, w, h];
}

/**
 * IIIF の画像 URL（`…/{region}/{size}/{rotation}/{quality}.{format}`）の領域の部分を、
 * 枠の座標に差し替えた切り出し URL にする。IIIF の形でない URL では空。
 * 領域は原寸の画素で読まれるので、`scale` (iiifScale) を掛ける。サイズは `full`。
 */
export function iiifCropUrl(
  imageUrl: string,
  b: readonly [number, number, number, number],
  scale: readonly [number, number] = [1, 1],
): string {
  const m = /^(.*)\/[^/]+\/[^/]+\/(?:!?\d+(?:\.\d+)?)\/((?:default|color|gray|bitonal)\.[A-Za-z0-9]+)(?:\?.*)?$/.exec(imageUrl);
  if (!m) return '';
  return `${m[1]}/${iiifXywh(b, scale).join(',')}/full/0/${m[2]}`;
}

/** 字と領域を、同じ形で扱うための 1 件。 */
interface Item {
  b: [number, number, number, number];
  text: string;
  status: string;
  attrs: Record<string, string> | undefined;
  score: number | undefined;
  order: number | undefined;
  rejectReason: string | null | undefined;
  autoText: string | undefined;
  verdict: string | undefined;
  conf: number | undefined;
  reason: string | undefined;
}

const fromChar = (c: CharExportRow): Item => ({
  b: [...c.b] as Item['b'],
  text: c.t,
  status: c.st,
  attrs: c.attrs,
  score: c.s,
  order: c.o,
  rejectReason: undefined,
  autoText: c.at,
  verdict: undefined,
  conf: undefined,
  reason: undefined,
});

const fromKao = (k: KaoExportRow): Item => ({
  b: [...k.b] as Item['b'],
  text: k.p,
  status: k.st,
  attrs: k.attrs,
  score: undefined,
  order: undefined,
  rejectReason: k.nt,
  autoText: k.ap,
  verdict: k.mv,
  conf: k.mc,
  reason: k.mr,
});

interface Ctx {
  unit: ExportUnit;
  canvas: ExportPageItem;
  source: ExportSourceInfo | null;
  fallback: Map<string, string>;
  readings: ReadingTable;
}

const isEmpty = (v: ExportCell | undefined): boolean => v === undefined || v === '' || (typeof v === 'string' && v.trim() === '');

function resolveOne(s: ExportSource, it: Item, cx: Ctx): ExportCell {
  const { canvas, source } = cx;
  const t = it.text.trim();
  const single = [...t].length === 1 ? t : '';
  switch (s.type) {
    case 'field': {
      const own = it.attrs?.[s.name];
      if (own !== undefined && own.trim() !== '') return own;
      return lookup(canvas.metadata, s.name) || lookup(source?.metadata, s.name) || cx.fallback.get(s.name) || '';
    }
    case 'constant':
      return s.value;
    case 'blank':
      return '';
    case 'text':
      return t;
    case 'x1':
      return it.b[0];
    case 'y1':
      return it.b[1];
    case 'x2':
      return it.b[2];
    case 'y2':
      return it.b[3];
    case 'width':
      return it.b[2] - it.b[0];
    case 'height':
      return it.b[3] - it.b[1];
    case 'score':
      return it.score ?? '';
    case 'status':
      return it.status;
    case 'rejectReason':
      return it.rejectReason ?? '';
    case 'order':
      return it.order ?? '';
    case 'autoText':
      return it.autoText ?? '';
    case 'machineVerdict':
      return it.verdict ?? '';
    case 'machineConfidence':
      return it.conf ?? '';
    case 'machineReason':
      return it.reason ?? '';
    case 'canvasLabel':
      return canvas.label;
    case 'imageUrl':
      return canvas.imageUrl;
    case 'canvasId':
      return canvas.canvasId;
    case 'iiifCanvasId':
      return canvas.iiifCanvasId ?? '';
    case 'sourceTitle':
      return source?.title ?? '';
    case 'canvasLink':
      return canvas.links?.[0]?.url ?? '';
    case 'sourceLink':
      return source?.links[0]?.url ?? '';
    case 'iiifCrop':
      return iiifCropUrl(canvas.imageUrl, it.b, iiifScale(canvas));
    case 'iiifXywh':
      // IIIF のキャンバス (原寸) の画素。`#xywh=` にそのまま使える。x1..y2 は取り込んだ画像の画素のまま
      return iiifXywh(it.b, iiifScale(canvas)).join(',');
    case 'codepoint':
      return charCode(t);
    case 'onyomi':
    case 'kunyomi':
    case 'daikanwa':
      return (single ? cx.readings[single]?.[READING_INDEX[s.type]] : undefined) ?? '';
  }
}

/** 出どころを順に試し、最初に空でない値を使う。全部空なら ''。 */
function resolveChain(chain: readonly ExportSource[], it: Item, cx: Ctx): ExportCell {
  for (const s of chain) {
    const v = resolveOne(s, it, cx);
    if (!isEmpty(v)) return v;
  }
  return '';
}

export const profileHeader = (p: ExportProfile): string[] => p.columns.map((c) => c.header);

/** 行にする件を選ぶ（スキップの規則・クラスの絞り込み・字の読み順）。 */
function pickItems(p: ExportProfile, canvas: ExportPageItem): Item[] {
  let items =
    p.unit === 'char'
      ? [...canvas.chars].sort((a, b) => a.o - b.o).map(fromChar)
      : canvas.kaos.map(fromKao);
  if (p.unit === 'region' && p.regionClasses) {
    const set = new Set(p.regionClasses);
    items = items.filter((i) => set.has(i.text));
  }
  if (p.skip.includes('rejected')) items = items.filter((i) => i.status !== 'rejected');
  if (p.skip.includes('empty')) items = items.filter((i) => i.text.trim() !== '');
  return items;
}

/**
 * 1 コマ分の行を作る。字は読み順、領域は受け取った順。
 * `readings` は `needsReadings(profile)` のときだけ要る（無ければ空として扱う）。
 */
export function exportRows(
  profile: ExportProfile,
  canvas: ExportPageItem,
  source: ExportSourceInfo | null,
  fields: ProjectFields | null,
  readings: ReadingTable = {},
): ExportCell[][] {
  const cx: Ctx = {
    unit: profile.unit,
    canvas,
    source,
    fallback: defaults(fields, profile.unit === 'char' ? 'char' : 'region'),
    readings,
  };
  return pickItems(profile, canvas).map((it) => profile.columns.map((c) => resolveChain(c.source, it, cx)));
}

/** 並べ替えの単位。1 コマと、その史料。 */
export interface ExportPage {
  sourceId: string;
  canvas: ExportPageItem;
  source: ExportSourceInfo | null;
}

/** SQLite の既定（BINARY）と同じ比べ方。編集画面の `ORDER BY sort_order, label` に揃える。 */
const binary = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 表の行の順に、コマを並べ直す。史料の並び → 画像の並び → ラベルの順。
 *
 * 書き出しの API はページ送りのためコマ ID 順に返すので、そのまま行にすると
 * 丁頁が 6, 4, 5, 3 のように前後する。Excel を組む側（ブラウザ）が全部読み終えてから使う。
 * 史料の並びが同じ値のときは、史料ごとにまとまるよう史料 ID で分ける。
 */
export function sortExportPages<T extends ExportPage>(pages: readonly T[]): T[] {
  const order = (n: number | undefined) => n ?? Number.MAX_SAFE_INTEGER;
  return [...pages].sort(
    (a, b) =>
      order(a.source?.sortOrder) - order(b.source?.sortOrder) ||
      binary(a.sourceId, b.sourceId) ||
      order(a.canvas.sortOrder) - order(b.canvas.sortOrder) ||
      binary(a.canvas.label, b.canvas.label),
  );
}
