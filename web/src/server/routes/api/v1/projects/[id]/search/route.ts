import { HttpError, jsonResponse, requireProjectRole, withOptionalAuth } from '@/lib/api-route';
import type { MachineVerdict, Provenance, ShapeQuery } from '@/storage/types';

/**
 * 登録・校訂したデータの検索。
 *
 * これが SQL に戻した最大の見返り。Firestore ではドキュメント設計上いちばん
 * 苦手だった問い合わせが、(project_id, text) のインデックス 1 本で済む。
 * 既存の文字形ビューアと同じことを、この環境の中で直接やれる。
 *
 *   GET .../search                        → 字種の一覧 (出現数の多い順)
 *   GET .../search?q=花                   → 「花」の字形をプロジェクト全体から
 *   GET .../search?q=候之間               → 語句がどのコマに出るか (前後の文脈付き)
 *   GET .../search?kind=kao               → 人物別の花押の一覧
 *   GET .../search?kind=kao&q=足利義満    → その人物の花押
 *
 * 共通の絞り込み:
 *   provenance=verified                      人が確認したものだけ (fixed)
 *   provenance=auto|imported|fixed|rejected  出所を名指し
 *   approved=1                               承認済みのコマだけ (export?approved=1 と同じ基準)
 *   machine=accept|reject|uncertain|none     生成 AI の再検証結果で絞る (none = 未検証)
 *   unreviewed=1                             人がまだ結論を出していないものだけ
 *   source=<source_id>                       史料で絞る
 *   limit=<n>                                既定 200・上限 500
 *
 * `provenance=verified` と `approved=1` は**別の軸**。前者は「誰か 1 人が直した注記」、
 * 後者は「レビュアが目を通したコマ」。学習データを見に行く時に効くのは後者で、
 * 書き出し (`export?approved=1`) と基準を揃えてある。
 *
 * **`machine=reject&unreviewed=1` がレビューの入口**。「生成 AI が『これは対象ではない』と
 * 言っているのに、まだ誰も見ていない」もので、ここから開くのがいちばん速い。
 * 逆に `machine=reject&provenance=fixed` は**機械と人が食い違った**もので、
 * 検出器を鍛え直す材料になる (数は少ないが価値が高い)。
 */

const PROVENANCES: readonly string[] = ['auto', 'imported', 'fixed', 'rejected', 'verified'];
const MACHINE: readonly string[] = ['accept', 'reject', 'uncertain', 'none'];

// 公開プロジェクトは未ログインでも検索できる (権限は下の requireProjectRole が見る)。
export const GET = withOptionalAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'viewer');

  const params = new URL(req.url).searchParams;
  // text= は最初の版での名前。既に叩いている呼び出し元のために受け続ける。
  const q = (params.get('q') ?? params.get('text') ?? '').trim();
  const kind = params.get('kind') ?? 'char';
  const limit = Math.min(Number(params.get('limit') ?? 200) || 200, 500);

  const provenance = params.get('provenance');
  if (provenance && !PROVENANCES.includes(provenance)) {
    throw new HttpError(400, `provenance は ${PROVENANCES.join(' / ')} のいずれかです`);
  }
  const machine = params.get('machine');
  if (machine && !MACHINE.includes(machine)) {
    throw new HttpError(400, `machine は ${MACHINE.join(' / ')} のいずれかです`);
  }

  const query: ShapeQuery = {
    limit,
    provenance: (provenance as Provenance | 'verified' | null) ?? null,
    sourceId: params.get('source'),
    approved: params.get('approved') === '1',
    machineVerdict: (machine as MachineVerdict | 'none' | null) ?? null,
    unreviewedOnly: params.get('unreviewed') === '1',
  };

  if (kind === 'kao') {
    if (!q) {
      const { limit: _l, provenance: _p, ...rest } = query;
      return jsonResponse({ kind, people: await ctx.repo.kaosByPerson(id, rest) });
    }
    return jsonResponse({ kind, person: q, hits: await ctx.repo.searchKaoShapes(id, q, query) });
  }
  if (kind !== 'char') throw new HttpError(400, 'kind は char / kao のいずれかです');

  if (!q) {
    const { limit: _limit, ...rest } = query;
    return jsonResponse({ kind, inventory: await ctx.repo.charInventory(id, limit, rest) });
  }
  // 1 文字なら字形を集める (字形検索)。2 文字以上は語句としてコマを探す。
  if ([...q].length === 1) {
    return jsonResponse({ kind, text: q, hits: await ctx.repo.searchCharShapes(id, q, query) });
  }
  return jsonResponse({ kind, text: q, phrases: await ctx.repo.searchPhrase(id, q, query) });
});
