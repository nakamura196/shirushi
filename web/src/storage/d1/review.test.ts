/**
 * レビュー・履歴読み出しスライスのテスト。
 *
 * 承認の段 (`approved`) は**書き出しの選別基準**なので、承認印が正しい時にだけ
 * 押され、差し戻しで必ず落ちることを固定しておく。ここが緩むと
 * 「誰も見ていないのに承認者名だけ残る」コマができ、正例の抽出が信用できなくなる。
 *
 * 遷移の可否そのもの (誰が何をできるか) は domain/review.ts のテストが見ている。
 * ここは D1 に書いた結果の話だけ。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { BBox, CharInput, Project, Repository, User } from '../types';
import { canvasUrl, createTestRepo, seedCanvas, seedProject, seedUser } from '../testing/harness';

let repo: Repository;
let owner: User;
let project: Project;
let sourceId: string;
let canvasId: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  sourceId = seeded.source.id;
  canvasId = seeded.canvasId;
});

describe('承認と差し戻し', () => {
  it('承認したら承認者と日時が残る', async () => {
    const reviewer = await seedUser(repo, 'reviewer', '査読者');
    await repo.setCanvasReview(canvasId, 'approved', reviewer.id, reviewer.id);

    const c = await repo.findCanvas(canvasId);
    expect(c).toMatchObject({ status: 'approved', reviewedBy: reviewer.id });
    expect(c!.reviewedAt).not.toBeNull();
  });

  it('差し戻したら承認印は落ちる (承認済みの痕跡を残さない)', async () => {
    await repo.setCanvasReview(canvasId, 'approved', owner.id, owner.id);
    await repo.setCanvasReview(canvasId, 'in_progress', owner.id, owner.id);

    expect(await repo.findCanvas(canvasId)).toMatchObject({
      status: 'in_progress',
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  it('承認待ちのコマを古い順に並べる (レビュアの作業待ち行列)', async () => {
    const second = await seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', 1), { sortOrder: 1 });
    const third = await seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', 2), { sortOrder: 2 });

    await repo.setCanvasStatus(canvasId, 'needs_review', owner.id);
    await repo.setCanvasStatus(second, 'needs_review', owner.id);
    await repo.setCanvasReview(third, 'approved', owner.id, owner.id);

    const queue = await repo.listNeedsReview(project.id, 10);
    expect(queue.map((c) => c.id).sort()).toEqual([canvasId, second].sort());
    expect(queue.some((c) => c.id === third)).toBe(false);
  });
});

/**
 * 確認待ちキューの並び (docs/CONFIDENCE.md)。
 *
 * ここで固定したいのは 2 つ。
 *   1. **既定 (先入れ先出し) が変わっていないこと。** 自信度順を足したせいで、
 *      いま運用している人の待ち行列の意味が黙って変わるのがいちばん困る
 *   2. `order=confidence` で**怪しいコマが先に来ること**。並びの根拠は
 *      「低いほど誤りが多い」という単調性だけで、閾値による判定ではない
 */
describe('確認待ちキューの並び', () => {
  /**
   * `updated_at` はミリ秒までしか無く、続けて申告すると同じ値になりうる。
   * **既定が先入れ先出しのままか**を見る以上、申告の間は明示的に空ける。
   */
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

  const char = (det: number, rec: number | null = null): CharInput => ({
    b: [0, 0, 10, 10] as BBox,
    text: '文',
    detScore: det,
    recScore: rec,
  });

  /** 低信頼なし / 1 件 (0.3) / 1 件 (0.1) / 3 件。**申告順と怪しさ順がちょうど逆**になるようにしてある。 */
  let quiet: string;
  let one: string;
  let low: string;
  let many: string;

  beforeEach(async () => {
    const make = async (index: number): Promise<string> =>
      seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', index), { sortOrder: index });
    quiet = await make(1);
    one = await make(2);
    low = await make(3);
    many = await make(4);

    await repo.bulkInsertAnnotations(quiet, [char(0.95), char(0.9)], [], owner.id);
    await repo.bulkInsertAnnotations(one, [char(0.3)], [], owner.id);
    await repo.bulkInsertAnnotations(low, [char(0.1)], [], owner.id);
    await repo.bulkInsertAnnotations(many, [char(0.2), char(0.4), char(0.45)], [], owner.id);

    for (const id of [quiet, one, low, many]) {
      await repo.setCanvasStatus(id, 'needs_review', owner.id);
      await tick();
    }
  });

  it('既定は申告の古い順のまま (自信度順を足しても運用を変えない)', async () => {
    expect((await repo.listNeedsReview(project.id, 10)).map((c) => c.id)).toEqual([
      quiet,
      one,
      low,
      many,
    ]);
    // 並び順を省いた時も同じ。既定は updated_at
    expect((await repo.listReviewQueue(project.id, { limit: 10 })).map((c) => c.id)).toEqual([
      quiet,
      one,
      low,
      many,
    ]);
  });

  it('怪しい順にすると、低信頼の注記が多いコマから来る', async () => {
    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence' });
    // many(3 件) → low(1 件・最低 0.1) → one(1 件・最低 0.3) → quiet(0 件)
    expect(q.map((c) => c.id)).toEqual([many, low, one, quiet]);
    // 件数が同じ 2 枚は最低スコアの低い方が先。平均だと one が先に来てしまう
    expect(q.map((c) => c.lowConfidence)).toEqual([3, 1, 1, 0]);
    expect(q.map((c) => c.minScore)).toEqual([0.2, 0.1, 0.3, 0.9]);
  });

  it('注記が 1 件も無いコマは、疑うものが無い扱いで最後に回る', async () => {
    const empty = await seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', 5), {
      sortOrder: 5,
    });
    await repo.setCanvasStatus(empty, 'needs_review', owner.id);

    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence' });
    expect(q[q.length - 1].id).toBe(empty);
    expect(q[q.length - 1].minScore).toBeNull(); // NULL を最低スコア 0 と読み違えていない
  });

  it('人が結論を出した注記は数えない (片付けたものが先頭に居座らない)', async () => {
    // many の 3 件を人が確認・却下する。det_score は低いままだが、もう見る必要はない
    const chars = await repo.listChars(many);
    await repo.updateChar(chars[0].id, { provenance: 'fixed' }, owner.id);
    await repo.updateChar(chars[1].id, { provenance: 'rejected' }, owner.id);
    await repo.updateChar(chars[2].id, { provenance: 'fixed' }, owner.id);
    // 編集すると確認依頼が取り下がる (承認後の編集と同じ規則) ので、出し直す
    await repo.setCanvasStatus(many, 'needs_review', owner.id);

    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence' });
    expect(q.find((c) => c.id === many)).toMatchObject({ lowConfidence: 0, minScore: null });
    expect(q[0].id).toBe(low); // 先頭は残っている中でいちばん低い
  });

  it('花押も同じ 1 件として数える (確認の手間は文字と変わらない)', async () => {
    await repo.addKao(quiet, { b: [1, 2, 3, 4], detScore: 0.2, provenance: 'auto' }, owner.id);
    await repo.setCanvasStatus(quiet, 'needs_review', owner.id);

    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence' });
    expect(q.find((c) => c.id === quiet)).toMatchObject({ lowConfidence: 1, minScore: 0.2 });
  });

  it('文字は検出と読みの低い方で見る (片方が高いだけで隠れない)', async () => {
    // 矩形は自信満々だが読みが怪しい字。平均や det だけを見ると取りこぼす
    await repo.bulkInsertAnnotations(quiet, [char(0.99, 0.05)], [], owner.id);
    await repo.setCanvasStatus(quiet, 'needs_review', owner.id);

    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence' });
    // 1 件しか低くないので many の後だが、同じ 1 件の low(0.1) / one(0.3) より前に来る
    expect(q.map((c) => c.id)).toEqual([many, quiet, low, one]);
    expect(q[1]).toMatchObject({ lowConfidence: 1, minScore: 0.05 });
  });

  it('目盛りは動かせる (判定の境界ではないので、動かしても壊れない)', async () => {
    const q = await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence', threshold: 0.15 });
    // 0.15 以下は low の 1 件だけ。単調性しか使っていないので順位はほぼ保たれる
    expect(q[0].id).toBe(low);
    expect(q.map((c) => c.lowConfidence)).toEqual([1, 0, 0, 0]);
    // 範囲外の目盛りは既定 (0.5) に戻す。SQL に素の値を渡さないため
    expect(
      (await repo.listReviewQueue(project.id, { limit: 10, order: 'confidence', threshold: 42 }))[0].id,
    ).toBe(many);
  });

  it('人が結論を出した数を併記できる (承認の条件ではなく進捗)', async () => {
    // 承認 = 「レビュアがコマ全体に目を通した」宣言なので、0 件でも承認はできる。
    // ただし何件見られているか分からないと、レビュアが判断材料を持てない。
    const chars = await repo.listChars(many);
    await repo.updateChar(chars[0].id, { provenance: 'fixed' }, owner.id);
    await repo.updateChar(chars[1].id, { provenance: 'rejected' }, owner.id);
    await repo.setCanvasStatus(many, 'needs_review', owner.id);

    const q = await repo.listReviewQueue(project.id, { limit: 10 });
    // 却下も「人が結論を出した」に数える。見る手間は同じで、判断は済んでいる
    expect(q.find((c) => c.id === many)?.verified).toBe(2);
    // 何も直していないコマは 0 (承認できないわけではない)
    expect(q.find((c) => c.id === low)?.verified).toBe(0);
  });

  it('編集しても確認依頼は取り下がらず、行列に残る', async () => {
    // 依頼は「見てほしい」という申告。依頼した本人が直後に 1 か所直しただけで依頼が消え、
    // しかも画面に出ないので、依頼したはずの写真が確認待ちに出なかった (2026-09-28)。
    // 中身の時点に結びつくのは承認のほうだけ (承認は編集で外れる)。
    await repo.addChar(one, { b: [1, 2, 3, 4], text: '後から足した' }, owner.id);

    expect((await repo.findCanvas(one))?.status).toBe('needs_review');
    const q = await repo.listReviewQueue(project.id, { limit: 10 });
    expect(q.some((c) => c.id === one)).toBe(true);
  });

  it('承認済みは並び順によらず出てこない', async () => {
    await repo.setCanvasReview(many, 'approved', owner.id, owner.id);
    for (const order of ['updated_at', 'confidence'] as const) {
      const q = await repo.listReviewQueue(project.id, { limit: 10, order });
      expect(q.some((c) => c.id === many)).toBe(false);
    }
  });
});

describe('履歴のページング', () => {
  beforeEach(async () => {
    for (let i = 0; i < 5; i++) {
      await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'char.edit', refId: `c${i}` }]);
    }
  });

  it('カーソルで最後まで辿れて、終端で null になる', async () => {
    const seen: number[] = [];
    let before: number | null = null;
    for (;;) {
      const page: Awaited<ReturnType<Repository['listActivityPage']>> = await repo.listActivityPage(
        project.id,
        null,
        2,
        before,
      );
      seen.push(...page.entries.map((e) => e.id));
      if (page.nextBefore === null) break;
      before = page.nextBefore;
    }

    expect(seen.length).toBe(5);
    expect(new Set(seen).size).toBe(5); // 境目で重複も取りこぼしも無い
    expect([...seen].sort((a, b) => b - a)).toEqual(seen); // 新しい順のまま
  });

  it('コマで絞れる', async () => {
    const other = await seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', 3), { sortOrder: 3 });
    await repo.logActivity(project.id, owner.id, [{ canvasId: other, kind: 'char.add' }]);

    const page = await repo.listActivityPage(project.id, other, 10, null);
    expect(page.entries.map((e) => e.kind)).toEqual(['char.add']);
    expect(page.nextBefore).toBeNull();
  });

  it('種類を除ける (「最近の作業」から一括投入を外す)', async () => {
    await repo.logActivity(project.id, owner.id, [
      { canvasId, kind: 'canvas.import' },
      { canvasId, kind: 'canvas.import' },
    ]);
    const page = await repo.listActivityPage(project.id, null, 3, null, null, ['canvas.import']);
    // 投入の 2 行が新しい方にあっても、1 ページ目に人の作業が並ぶ
    expect(page.entries.map((e) => e.kind)).toEqual(['char.edit', 'char.edit', 'char.edit']);
    expect(page.nextBefore).not.toBeNull();
    const all = await repo.listActivityPage(project.id, null, 10, null);
    expect(all.entries.filter((e) => e.kind === 'canvas.import')).toHaveLength(2);
  });

  it('注記 1 件で絞れる (選んだ枠の履歴)', async () => {
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'kao.edit', refId: 'c2' }]);
    const page = await repo.listActivityPage(project.id, canvasId, 10, null, 'c2');
    expect(page.entries.map((e) => e.kind)).toEqual(['kao.edit', 'char.edit']);
    expect(page.entries.every((e) => e.refId === 'c2')).toBe(true);
  });
});

describe('貢献の集計', () => {
  it('直した数・却下した数・承認した数を別々に数える', async () => {
    const editor = await seedUser(repo, 'editor', '翻刻者');
    await repo.logActivity(project.id, editor.id, [
      { canvasId, kind: 'char.add' },
      { canvasId, kind: 'char.edit' },
      { canvasId, kind: 'char.edit' },
      { canvasId, kind: 'kao.reject' },
    ]);
    await repo.logActivity(project.id, owner.id, [
      { canvasId, kind: 'canvas.approve' },
      { canvasId, kind: 'canvas.unapprove' },
    ]);

    const contribs = await repo.contributions(project.id, null);
    const byUser = Object.fromEntries(contribs.map((c) => [c.userId, c]));

    expect(byUser[editor.id]).toMatchObject({ userName: '翻刻者', edits: 3, rejects: 1, reviews: 0 });
    expect(byUser[editor.id].counts['char.edit']).toBe(2);
    // 却下は「直した数」に混ぜない。表示側で同じだけ評価することを忘れないため
    expect(byUser[editor.id].counts['kao.reject']).toBe(1);
    expect(byUser[owner.id]).toMatchObject({ edits: 0, rejects: 0, reviews: 2 });
    // 多い順
    expect(contribs[0].userId).toBe(editor.id);
  });

  it('期間で切れる', async () => {
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'char.edit' }]);
    expect((await repo.contributions(project.id, '2000-01-01T00:00:00.000Z')).length).toBe(1);
    expect(await repo.contributions(project.id, '9999-01-01T00:00:00.000Z')).toEqual([]);
  });
});

describe('直近の作業 (プロジェクトの画面の集計)', () => {
  const box = [1, 2, 3, 4];
  it('確認・修正・追加・却下を分けて数え、取り込みだけの人は出さない', async () => {
    const editor = await seedUser(repo, 'editor', '点検者');
    await repo.logActivity(project.id, editor.id, [
      // 位置も種類も変えずに確定 → 確認
      { canvasId, kind: 'kao.edit', before: { b: box, p: 'column', st: 'imported' }, after: { b: box, p: 'column', st: 'fixed' } },
      { canvasId, kind: 'kao.edit', before: { b: box, p: 'column', st: 'imported' }, after: { b: box, p: 'column', st: 'fixed' } },
      // 種類を変えた → 修正
      { canvasId, kind: 'kao.edit', before: { b: box, p: 'column', st: 'imported' }, after: { b: box, p: 'dome', st: 'fixed' } },
      { canvasId, kind: 'kao.add', after: { b: box } },
      { canvasId, kind: 'kao.reject', before: { st: 'imported' }, after: { st: 'rejected' } },
    ]);
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'canvas.import' }]);

    const { users, capped } = await repo.recentWork(project.id, '2000-01-01T00:00:00.000Z', 100);
    expect(capped).toBe(false);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ userName: '点検者', confirmed: 2, fixed: 1, added: 1, rejected: 1, canvases: 1 });
  });

  it('一括投入したコマは「手を入れたコマ」に数えない', async () => {
    const other = await seedCanvas(repo, project.id, sourceId, owner.id, canvasUrl('a', 3), { sortOrder: 3 });
    await repo.logActivity(project.id, owner.id, [
      { canvasId, kind: 'canvas.import' },
      { canvasId: other, kind: 'canvas.import' },
      { canvasId, kind: 'kao.add' },
    ]);
    const { users } = await repo.recentWork(project.id, '2000-01-01T00:00:00.000Z', 100);
    expect(users[0]).toMatchObject({ added: 1, canvases: 1 });
  });

  it('期間の外は数えず、上限で打ち切ったことを返す', async () => {
    const editor = await seedUser(repo, 'editor', '点検者');
    await repo.logActivity(project.id, editor.id, [
      { canvasId, kind: 'kao.add' },
      { canvasId, kind: 'kao.add' },
      { canvasId, kind: 'kao.add' },
    ]);
    expect((await repo.recentWork(project.id, '9999-01-01T00:00:00.000Z', 100)).users).toEqual([]);
    const r = await repo.recentWork(project.id, '2000-01-01T00:00:00.000Z', 2);
    expect(r.capped).toBe(true);
    expect(r.users[0].added).toBe(2);
  });

  it('プロジェクト全体の履歴にコマのラベルが付く', async () => {
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'kao.add' }]);
    const page = await repo.listActivityPage(project.id, null, 10, null);
    expect(page.entries[0].canvasLabel).toBeTruthy();
  });
});
