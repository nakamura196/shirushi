/**
 * AI の自信度 (`chars.det_score` / `rec_score`、`kaos.det_score`) の扱い方
 * (docs/CONFIDENCE.md)。
 *
 * **判定には使わない。作業の順番にだけ使う。** 根拠はこの研究グループ自身が
 * 中世文書の花押 419 件で測った実データで、0.9 以上でも 8.1% が誤検出、
 * 0.3–0.5 帯にいたっては 54.8% (ほぼコイントス) だった。閾値でどこを切っても
 * 「切った側が正しい」とは言えない。加えて草名・影字のような系統的な誤りは
 * **高信頼度のまま誤る**ので、自信度では原理的に弾けない。
 *
 * 一方で**単調性はある** (低いほど誤りが多い)。順位付けに必要なのは単調性だけで、
 * 較正 (score = 正解確率) は要らない。だから並び順と絞り込みには使える。
 *
 * ここを純関数に切り出してあるのは、「何を自信度とみなすか」の定義が
 * ストレージのスライス 2 つ (`d1/review.ts` の待ち行列、`d1/search.ts` の注記引き当て)
 * に分かれて置かれるため。**定義が 2 か所に写ると必ず乖離する**ので、
 * SQL 側の式もここから配る。
 */

/**
 * 「低い」とみなす既定の目盛り。
 *
 * **判定の境界ではない。** 0.5 にしてあるのは、上の実データで誤検出率が最も高い
 * (= 最も当てにならない) のが 0.3–0.5 帯で、そこまでを確実に含めたいから。
 * 単調性しか仮定していないので、この値を動かしても順位はほとんど変わらない
 * — つまりこの数字は結果を左右しない。呼び出し側が上書きできるようにしてあるのは、
 * 「動かせる目盛り」であって「決定境界ではない」ことを形で示すためでもある。
 */
export const LOW_CONFIDENCE_THRESHOLD = 0.5;

/**
 * 文字 1 個の自信度。**検出と読みの低い方**を採る。
 *
 * 検出 (det) と読み (rec) は別の失敗の仕方をする。矩形は正しいが読みが怪しい字も、
 * 読みは尤もらしいが矩形が怪しい字も、どちらも人が見るべきものなので、
 * 平均や積ではなく min にする (平均だと片方が高いだけで隠れる)。
 * `rec` が無い (未認識) 行は det だけで見る。
 */
export const charScore = (det: number, rec: number | null | undefined): number =>
  rec === null || rec === undefined ? det : Math.min(det, rec);

/**
 * 上と同じ値を SQL で出す式。**`charScore` と必ず対にすること。**
 * `alias` は `chars` に付けた別名。
 */
export const charScoreSql = (alias: string): string =>
  `MIN(${alias}.det_score, COALESCE(${alias}.rec_score, ${alias}.det_score))`;

/** 花押は検出しか無いので det_score そのもの。対称性のために式を用意しておく。 */
export const kaoScoreSql = (alias: string): string => `${alias}.det_score`;

/**
 * まだ人が見ていない注記だけを対象にするための条件。
 *
 * `fixed` / `rejected` は**人が結論を出したもの**なので、スコアが低かろうと
 * 確認待ちには要らない。ここを外すと、片付けたはずの誤検出が
 * (却下しても低スコアのまま残るので) 永久に待ち行列の先頭に居座る。
 */
export const UNVERIFIED_SQL = (alias: string): string =>
  `${alias}.provenance IN ('auto', 'imported')`;

/**
 * 外から来た閾値を 0–1 に収める。範囲外・数値でないものは既定に戻す。
 * SQL に素の値を渡す前に必ず通すこと。
 */
export function normalizeThreshold(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) {
    return LOW_CONFIDENCE_THRESHOLD;
  }
  return n;
}
