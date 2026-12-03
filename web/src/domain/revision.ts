/**
 * 「開いていた画面が見ていた版」と現在の版を突き合わせる (docs/TODO.md B)。
 *
 * コマ全体を書き換える操作 (控えからの復元) は、**他の人がその間に直した分を
 * まるごと消す**。自分が推論を流した後に別の人が 30 分かけて直していたら、
 * 取り消しボタン 1 つでその 30 分が消える。
 *
 * 判定そのものは 1 行だが、**送られてこなかった場合にどうするか**に意味がある。
 * 「revision が無ければ素通し」にしてあるのは、CLI や既存の呼び出しを壊さないため。
 * 締める側 (画面) が必ず送る、という約束で運用する。
 */

/**
 * 書き込みを弾くべきか。
 *
 * `expected` が数値でない (未送信・型違い・NaN) 場合は **弾かない**。
 * 送ってきた場合だけ、現在の版と一致するかを見る。
 */
export function isStaleWrite(expected: unknown, actual: number): boolean {
  if (typeof expected !== 'number' || !Number.isFinite(expected)) return false;
  return expected !== actual;
}
