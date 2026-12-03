import { jsonResponse, requireProjectRole, withProjectRead } from '@/lib/api-route';
import { loadExportPage, readExportOptions } from '@/lib/export-page';

/**
 * 校訂結果の書き出し。**この仕組みの出口。**
 *
 * 既定は人手で検証済み (fixed / rejected) の注記だけを返す。
 *   fixed    … 正例
 *   rejected … ハードネガティブ (花押なら草名・影字)
 * 正例だけでは検出器は系統的な誤検出を学べないので、却下を理由付きで出せることに意味がある。
 *
 * 文字は **モデルの出力 (`at` / `ab`) と人の最終値 (`t` / `b`) を並べて**返す。
 * 花押も同じで、人物名は `ap` / `p`、矩形は `ab` / `b` の対になる。
 * 再学習でいちばん効くのがこの対で、単なる正解ラベルより「どこをどう間違えたか」が効く。
 * 以前はモデルの出力が activity にしか無く、履歴を刈った時点で失われる形だった
 * (migration 0006 / 0007 / docs/DATA_MODEL.md)。
 *
 * `approved=1` を付けると、**レビュアが承認したコマ**だけに絞る
 * (docs/COLLABORATION.md §2.1)。`fixed` は「誰か 1 人が触った」でしかないので、
 * 本気で学習に使う取り出しはこちらを使う。承認の段を作った目的がこれ。
 *
 * `meta=1` を付けると、コマと史料の資料情報も返す（形式を選んだ Excel の書き出しが、
 * 項目の値を埋めるのに使う。docs/FIELD_DEFINITIONS.md §7）。
 * 史料は、そのページに出てくるものだけを `sources` に 1 回ずつ載せる。
 * 史料とコマの並び順（`sortOrder`）も付ける。ページングはコマ ID 順なので、
 * 表の行を「史料 → 画像の並び → ラベル」に並べ直すのは受け取った側が行う。
 * 列を設定した表（形式）の行が要るときは `/export/rows` を使う。
 *
 * Worker のメモリに全部は載らないので、コマ ID のカーソルでページングする。
 *   GET /api/v1/projects/{id}/export?after=<canvasId>&limit=50&all=1&approved=1&meta=1
 */
export const GET = withProjectRead(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');

  const o = readExportOptions(new URL(req.url).searchParams);
  const { items, sources, nextAfter } = await loadExportPage(ctx, id, o);
  return jsonResponse(o.withMeta ? { items, sources, nextAfter } : { items, nextAfter });
});
