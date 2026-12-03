/**
 * 履歴 1 件が「何をした」ものかを、人に見せる言葉の単位で分ける。
 *
 * 記録の種類 (kind) だけでは足りない。枠を「正しい」と確かめた操作も、位置や種類を
 * 直した操作も、どちらも `kao.edit` で残る。履歴に全部「修正」と出ると、確かめただけの
 * 作業が直した作業に見える (2026-09-29、建築写真の点検で気づいた)。
 * 前後の中身 (`st` = 出所、`b` = 位置、`p` / `t` = 種類・読み) を比べて見分ける。
 *
 * **判定を変えたら `storage/d1/review.ts` の `recentWork` の SQL も合わせること。**
 * あちらは同じ判定を SQL の中で行っている (集計のために行を全部運ばないため)。
 */

export type WorkKind = 'confirm' | 'fix' | 'add' | 'reject';

const EDITS = new Set(['kao.edit', 'char.edit', 'char.move']);
const ADDS = new Set(['kao.add', 'char.add']);

function field(v: unknown, k: string): unknown {
  return v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 人の作業でないもの (取り込み・承認など) は null。 */
export function workKindOf(kind: string, before: unknown, after: unknown): WorkKind | null {
  if (kind === 'kao.reject') return 'reject';
  if (ADDS.has(kind)) return 'add';
  if (!EDITS.has(kind)) return null;
  const confirmed =
    field(after, 'st') === 'fixed' &&
    field(before, 'st') !== 'fixed' &&
    same(field(before, 'b'), field(after, 'b')) &&
    same(field(before, 'p'), field(after, 'p')) &&
    same(field(before, 't'), field(after, 't'));
  return confirmed ? 'confirm' : 'fix';
}
