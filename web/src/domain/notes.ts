/**
 * 自由注記 (notes, migrations/0032) の純粋な部分。I/O なし。
 *
 * 座標は画像のピクセル (chars / kaos と同じ)。多角形の点は小数のまま持ち、
 * 外接矩形 (x1..y2) だけ整数に丸める (最小は切り捨て、最大は切り上げ。点が必ず内側に入る)。
 */

export type NoteShape = 'rect' | 'polygon';
export type NotePoint = [number, number];

export interface NoteMetadataItem {
  label: string;
  value: string;
}

export interface NoteInput {
  shape: NoteShape;
  /** 多角形の点 (3 点以上)。4 点なら 左上 → 左下 → 右下 → 右上。 */
  points?: NotePoint[];
  /** 矩形の [x1, y1, x2, y2]。 */
  b?: [number, number, number, number];
  body?: string;
  bodyFormat?: 'plain' | 'html';
  metadata?: NoteMetadataItem[];
  tags?: string[];
  provenance?: 'auto' | 'imported' | 'fixed' | 'rejected';
  sourceRef?: string | null;
  /** 取り込みで元の日時・人を残すとき。無ければ保存時の値。 */
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string | null;
  updatedBy?: string | null;
}

export interface NoteGeometry {
  shape: NoteShape;
  points: NotePoint[] | null;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** 形を検めて、保存する形 (外接矩形つき) にする。不正なら Error を投げる。 */
export function normalizeNoteGeometry(input: Pick<NoteInput, 'shape' | 'points' | 'b'>): NoteGeometry {
  if (input.shape === 'rect') {
    const b = input.b;
    if (!b || b.length !== 4 || !b.every(finite)) throw new Error('rect needs finite b [x1,y1,x2,y2]');
    const [x1, y1, x2, y2] = b;
    if (!(x1 < x2) || !(y1 < y2)) throw new Error('rect needs x1<x2 and y1<y2');
    return { shape: 'rect', points: null, x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) };
  }
  if (input.shape === 'polygon') {
    const pts = input.points;
    if (!Array.isArray(pts) || pts.length < 3) throw new Error('polygon needs at least 3 points');
    if (!pts.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))) {
      throw new Error('polygon points must be finite [x,y]');
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return {
      shape: 'polygon',
      points: pts.map((p) => [p[0], p[1]] as NotePoint),
      x1: Math.floor(Math.min(...xs)),
      y1: Math.floor(Math.min(...ys)),
      x2: Math.ceil(Math.max(...xs)),
      y2: Math.ceil(Math.max(...ys)),
    };
  }
  throw new Error('unknown note shape');
}

/** 壊れた JSON は空として読む (画面ごと落とさない)。 */
export function parseNoteMetadata(s: unknown): NoteMetadataItem[] {
  if (typeof s !== 'string') return [];
  try {
    const v = JSON.parse(s);
    if (!Array.isArray(v)) return [];
    return v
      .filter((x) => x && typeof x === 'object' && typeof x.label === 'string' && typeof x.value === 'string')
      .map((x) => ({ label: x.label, value: x.value }));
  } catch {
    return [];
  }
}

/** 空なら null (列に何も書かない)。 */
export function serializeNoteMetadata(m: NoteMetadataItem[] | null | undefined): string | null {
  if (!m || m.length === 0) return null;
  return JSON.stringify(m.map((x) => ({ label: x.label, value: x.value })));
}

export function parseNoteTags(s: unknown): string[] {
  if (typeof s !== 'string') return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function serializeNoteTags(t: string[] | null | undefined): string | null {
  if (!t || t.length === 0) return null;
  return JSON.stringify(t);
}

/** 保存した points の JSON を読む。壊れていれば null。 */
export function parseNotePoints(s: unknown): NotePoint[] | null {
  if (typeof s !== 'string') return null;
  try {
    const v = JSON.parse(s);
    if (!Array.isArray(v)) return null;
    if (!v.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))) return null;
    return v.map((p) => [p[0], p[1]] as NotePoint);
  } catch {
    return null;
  }
}
