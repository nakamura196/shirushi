/**
 * スナップショットの詰め方 (docs/COLLABORATION.md §1.2)。
 *
 * 控えは **位置固定の配列** で持つ。1 コマ数千字を許すので、
 * `{"x1":…,"y1":…}` のようにキー名を毎行繰り返すと、それだけで容量を使い切る。
 *
 * ただし位置固定は「6 番目が provenance で 7 番目が det_score」という暗黙の了解に
 * なり、**復元の INSERT で列の順番を 1 つずらしても何も言わずに通る**。
 * det_score の欄に reading_order が入った控えは、戻すまで気づけない。
 *
 * そこで詰める / ほどくをここに閉じ込め、SQL 側は名前付きの値だけを扱う。
 * `snapshot.test.ts` が往復を固定している。
 *
 * ## 機械の元の値 (`auto_*`) も運ぶ
 *
 * `auto_text` / `auto_person` と `auto_x1..y2` は「モデルの出力 → 人の最終値」の対を
 * 作るための列で、**再学習で効くのはこの対**。控えがこれを落とすと、復元した瞬間に
 * 教師データが不可逆に失われる (取り消しという安全機能が損失を作る)。
 *
 * ## 古い控えとの互換
 *
 * 版数は持たせない。**長さで見分ける** — `auto_*` を足す前の控えは 9 要素で、
 * 欠けていれば NULL 扱いにする。版数を持つと「版 1 の控えを版 2 のコードで戻す」
 * 分岐がこの先ずっと残るが、長さで足りるうちは足す理由がない。
 * 古い控えを戻すと `auto_*` は NULL になる — これは**控えを取った時点の情報が
 * 本当に無い**からで、新しい控えの損失とは別物。
 */

import { deserializeCharAttrs, type CharAttrs } from './charAttrs';

/**
 * [x1, y1, x2, y2, text, readingOrder, provenance, detScore, recScore,
 *  autoText, autoX1, autoY1, autoX2, autoY2, attrs]
 *
 * 末尾 6 つは省略可 = `auto_*` / `attrs` を足す前に取った控え。
 * `attrs` は 1 字ごとの項目の値 (migration 0021)。無ければ null。
 */
export type PackedChar = [
  number,
  number,
  number,
  number,
  string,
  number,
  string,
  number,
  number | null,
  (string | null)?,
  (number | null)?,
  (number | null)?,
  (number | null)?,
  (number | null)?,
  (CharAttrs | null)?,
];

/**
 * [x1, y1, x2, y2, person, personId, provenance, note, detScore,
 *  autoPerson, autoX1, autoY1, autoX2, autoY2, attrs]
 *
 * `attrs` は領域ごとの項目の値 (migration 0026)。省略可 = 足す前に取った控え。
 */
export type PackedKao = [
  number,
  number,
  number,
  number,
  string,
  string | null,
  string,
  string | null,
  number,
  (string | null)?,
  (number | null)?,
  (number | null)?,
  (number | null)?,
  (number | null)?,
  (CharAttrs | null)?,
];

/** 機械が出した矩形。4 列とも同時に入るか同時に NULL (migration 0006 / 0008)。 */
export interface SnapAutoBox {
  autoX1: number | null;
  autoY1: number | null;
  autoX2: number | null;
  autoY2: number | null;
}

export interface SnapChar extends SnapAutoBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text: string;
  readingOrder: number;
  provenance: string;
  detScore: number;
  recScore: number | null;
  autoText: string | null;
  /** 1 字ごとの項目の値。古い控えには無いので null (migration 0021)。 */
  attrs: CharAttrs | null;
}

export interface SnapKao extends SnapAutoBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  person: string;
  personId: string | null;
  provenance: string;
  note: string | null;
  detScore: number;
  autoPerson: string | null;
  /** 領域ごとの項目の値。古い控えには無いので null (migration 0026)。 */
  attrs: CharAttrs | null;
}

/** 機械の矩形は 4 列とも揃っている時だけ意味を持つ。1 つでも欠けたら全部 NULL に倒す。 */
function autoBox(r: {
  auto_x1?: number | null;
  auto_y1?: number | null;
  auto_x2?: number | null;
  auto_y2?: number | null;
}): [number | null, number | null, number | null, number | null] {
  const [x1, y1, x2, y2] = [r.auto_x1 ?? null, r.auto_y1 ?? null, r.auto_x2 ?? null, r.auto_y2 ?? null];
  return x1 == null || y1 == null || x2 == null || y2 == null ? [null, null, null, null] : [x1, y1, x2, y2];
}

/** ほどく側も同じ規則。古い控え (末尾が undefined) はここで NULL になる。 */
function unpackAutoBox(
  x1: number | null | undefined,
  y1: number | null | undefined,
  x2: number | null | undefined,
  y2: number | null | undefined,
): SnapAutoBox {
  const has = x1 != null && y1 != null && x2 != null && y2 != null;
  return {
    autoX1: has ? x1 : null,
    autoY1: has ? y1 : null,
    autoX2: has ? x2 : null,
    autoY2: has ? y2 : null,
  };
}

/** DB の行 (スネークケース) → 詰めた配列。 */
export function packChar(r: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text: string;
  reading_order: number;
  provenance: string;
  det_score: number;
  rec_score: number | null;
  auto_text?: string | null;
  auto_x1?: number | null;
  auto_y1?: number | null;
  auto_x2?: number | null;
  auto_y2?: number | null;
  /** 列の中身 (JSON 文字列)。 */
  attrs?: string | null;
}): PackedChar {
  return [
    r.x1, r.y1, r.x2, r.y2,
    r.text, r.reading_order, r.provenance, r.det_score, r.rec_score,
    r.auto_text ?? null, ...autoBox(r),
    // 配列の中では入れ子の JSON にする (文字列のまま入れると二重にエスケープされて膨らむ)。
    deserializeCharAttrs(r.attrs),
  ];
}

export function unpackChar(p: PackedChar): SnapChar {
  return {
    x1: p[0],
    y1: p[1],
    x2: p[2],
    y2: p[3],
    text: p[4],
    readingOrder: p[5],
    provenance: p[6],
    detScore: p[7],
    recScore: p[8],
    autoText: p[9] ?? null,
    ...unpackAutoBox(p[10], p[11], p[12], p[13]),
    attrs: p[14] ?? null,
  };
}

export function packKao(r: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  person: string;
  person_id: string | null;
  provenance: string;
  note: string | null;
  det_score: number;
  auto_person?: string | null;
  auto_x1?: number | null;
  auto_y1?: number | null;
  auto_x2?: number | null;
  auto_y2?: number | null;
  /** 列の中身 (JSON 文字列)。 */
  attrs?: string | null;
}): PackedKao {
  return [
    r.x1, r.y1, r.x2, r.y2,
    r.person, r.person_id, r.provenance, r.note, r.det_score,
    r.auto_person ?? null, ...autoBox(r),
    deserializeCharAttrs(r.attrs),
  ];
}

export function unpackKao(p: PackedKao): SnapKao {
  return {
    x1: p[0],
    y1: p[1],
    x2: p[2],
    y2: p[3],
    person: p[4],
    personId: p[5],
    provenance: p[6],
    note: p[7],
    detScore: p[8],
    autoPerson: p[9] ?? null,
    ...unpackAutoBox(p[10], p[11], p[12], p[13]),
    attrs: p[14] ?? null,
  };
}
