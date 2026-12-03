/**
 * 「モデルの出力 → 人の最終値」の対を書き出す形に整える純関数。
 *
 * 再学習でいちばん価値があるのは**モデルの出力と正解の対**で、単なる正解ラベルより
 * 「どこをどう間違えたか」が効く。以前はモデルの出力が `activity.before_json` にしか
 * 残っておらず、履歴を刈った瞬間に対が失われる形だった (migration 0006 / 0007)。
 *
 * 文字 (読み) と花押 (人物名) の両方を扱う。**規則は同じ**で、対を持たない行では
 * キーごと落とし、矩形は人が動かした時だけ付ける。
 *
 * ここに純関数として置いてあるのは、API ルート (`/projects/{id}/export`) が
 * Next.js の都合で GET / POST 以外を export できず、整形の規則をテストから直接
 * 触れないため (docs/PARALLEL_WORK.md §1 の「ドメインの純関数」)。
 */

import type { BBox, CharAnnotation, KaoAnnotation, MachineVerdict } from '@/storage/types';

/** 書き出し 1 文字分。`at` / `ab` が付いている行だけが「対」を持つ。 */
export interface CharExportRow {
  /** 人の最終値の矩形 */
  b: BBox;
  /** 人の最終値の読み */
  t: string;
  s: number;
  o: number;
  st: string;
  /** モデルが出した読み。対が無い行では**キーごと落とす** */
  at?: string;
  /** モデルが出した矩形。人が動かした時だけ付く (無ければ `b` がそのまま機械の値) */
  ab?: BBox;
  /** 1 字ごとの項目の値 (項目名 → 値。migration 0021)。何も入っていない行では**キーごと落とす** */
  attrs?: Record<string, string>;
}

/**
 * 対が無い行 (人が手で足した文字、履歴から復元できなかった行) では `at` を落とす。
 * 1 コマ 2 万字まで許しているので、`null` を全行に載せると書き出しがそれだけで膨らむ。
 */
export function charExportRow(c: CharAnnotation): CharExportRow {
  const row: CharExportRow = {
    b: c.b,
    t: c.text,
    s: c.detScore,
    o: c.readingOrder,
    st: c.provenance,
  };
  if (c.autoText !== null) row.at = c.autoText;
  if (c.autoB !== null) row.ab = c.autoB;
  if (c.attrs !== null) row.attrs = c.attrs;
  return row;
}

/** 書き出し 1 花押分。`ap` / `ab` が付いている行だけが「対」を持つ。 */
export interface KaoExportRow {
  /** 人の最終値の矩形 */
  b: BBox;
  /** 人の最終値の人物名 */
  p: string;
  st: string;
  /** 却下理由 ("草名" / "影字")。rejected の行にだけ入る */
  nt: string | null;
  /** モデル/インポート元が出した人物名。対が無い行では**キーごと落とす** */
  ap?: string;
  /** モデルが出した矩形。人が動かした時だけ付く (無ければ `b` がそのまま機械の値) */
  ab?: BBox;
  /**
   * 生成 AI の再検証 (migration 0009)。`mv` = accept / reject / uncertain。
   *
   * **書き出しに含めるのは、機械と人が食い違った所こそ学習材料だから。**
   * 「AI は違うと言ったが人は正しいと確定した」行は、AI の判定器を直す材料になる。
   * 再インポートで往復するので、この形のまま読み戻せる。
   */
  mv?: MachineVerdict;
  mc?: number;
  mr?: string;
  mb?: string;
  /** 領域ごとの項目の値 (項目名 → 値。migration 0026)。何も入っていない行では**キーごと落とす** */
  attrs?: Record<string, string>;
}

/**
 * 花押 1 件を書き出す形にする。`charExportRow` と同じ規則 (migration 0007)。
 *
 * `rejected` の行でも対は落とさない。草名・影字はハードネガティブとして残す設計で、
 * 「モデルが誰の花押だと言ったか」まで揃っていると、**なぜ間違えたか**が追える。
 */
export function kaoExportRow(k: KaoAnnotation): KaoExportRow {
  const row: KaoExportRow = {
    b: k.b,
    p: k.person,
    st: k.provenance,
    nt: k.note,
  };
  if (k.autoPerson !== null) row.ap = k.autoPerson;
  if (k.autoB !== null) row.ab = k.autoB;
  if (k.machine) {
    row.mv = k.machine.verdict;
    if (k.machine.conf !== null) row.mc = k.machine.conf;
    if (k.machine.reason !== null) row.mr = k.machine.reason;
    if (k.machine.by !== null) row.mb = k.machine.by;
  }
  if (k.attrs !== null) row.attrs = k.attrs;
  return row;
}

/** 読みが直っている = モデルが間違えた対。再学習で最も効く部分集合。 */
export const isCorrected = (row: CharExportRow): boolean =>
  row.at !== undefined && row.at !== row.t;

/** 人物名が直っている = モデルが人を取り違えた対。文字の `isCorrected` と同じ位置づけ。 */
export const isKaoCorrected = (row: KaoExportRow): boolean =>
  row.ap !== undefined && row.ap !== row.p;

/**
 * **生成 AI と人の判断が食い違った行。** 数は少ないが、AI の検証器を鍛え直す材料は
 * ここにしかない (合っていた行からは何も学べない)。
 *   - AI が reject と言ったのに人は残した (`fixed`)  … AI の誤検知
 *   - AI が accept と言ったのに人は却下した (`rejected`) … AI の見落とし
 */
export const isMachineDisagreement = (row: KaoExportRow): boolean =>
  (row.mv === 'reject' && row.st === 'fixed') || (row.mv === 'accept' && row.st === 'rejected');

/**
 * 矩形が動かされている = 検出のずれ。読み・人物名が合っていても学習の材料になる。
 * 文字と花押で規則が同じなので、どちらの行も受ける。
 */
export const isMoved = (row: { ab?: BBox }): boolean => row.ab !== undefined;
