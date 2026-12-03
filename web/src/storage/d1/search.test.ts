/**
 * 検索スライスのテスト。
 *
 * 押さえたいのは 2 つ。
 *   1. **却下 (`rejected`) が既定の検索結果に出ないこと。** 出ると字形の一覧が
 *      誤検出だらけになって使いものにならない。人が「これは違う」と付けた判定は
 *      消さずに持ち続けるので、絞り込みが効いていることをここで固定する。
 *   2. **語句検索が D1 のバインド変数上限に当たらないこと。** 候補コマの id を
 *      IN 句に並べるので、`PHRASE_CANDIDATE_CANVASES` を上げると 100 個制限に触れる。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { FakeD1Database } from '../testing/d1-fake';
import { D1_MAX_BOUND_PARAMS } from '../testing/d1-fake';
import type { BBox, CharInput, Project, Provenance, Repository, Source, User } from '../types';
import { canvasUrl, createTestRepo, seedCanvas, seedProject } from '../testing/harness';

let repo: Repository;
let db: FakeD1Database;
let owner: User;
let project: Project;
let sourceA: Source;
let sourceB: Source;

/** 1 コマ分の文字を読み順に並べて入れる。字ごとに出所を変えられる。 */
async function putText(
  canvasId: string,
  text: string,
  provenanceOf: (i: number, ch: string) => Provenance = () => 'auto',
): Promise<void> {
  const chars: CharInput[] = [...text].map((ch, i) => ({
    b: [0, i * 40, 30, i * 40 + 30] as BBox,
    text: ch,
    detScore: 0.9 - i * 0.01,
    readingOrder: i,
    provenance: provenanceOf(i, ch),
  }));
  await repo.bulkInsertAnnotations(canvasId, chars, [], owner.id);
}

/** 新しいコマを 1 枚作って、そこに文字を入れる。 */
async function canvasWith(
  source: Source,
  index: number,
  text: string,
  provenanceOf?: (i: number, ch: string) => Provenance,
): Promise<string> {
  const id = await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl(`s${index}`, index), {
    label: `${index} オモテ`,
    sortOrder: index,
  });
  await putText(id, text, provenanceOf);
  return id;
}

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  sourceA = seeded.source;
  sourceB = await repo.createSource({ projectId: project.id, title: '史料 B' });
});

describe('文字形検索', () => {
  let inA: string;

  beforeEach(async () => {
    // 「候」を 3 通りの出所で撒く: 人手確認済み / 未検証 / 却下
    inA = await canvasWith(sourceA, 1, '一見候也', (_i, ch) => (ch === '候' ? 'fixed' : 'auto'));
    await canvasWith(sourceB, 2, '候文');
    await canvasWith(sourceB, 3, '候', () => 'rejected');
  });

  it('プロジェクト全体から同じ字を集める', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50 });
    expect(hits.length).toBe(2);
    expect(hits.every((h) => h.text === '候')).toBe(true);
    // 切り出し表示に要る情報が揃っていること
    expect(hits[0]).toMatchObject({ imageWidth: 2000, imageHeight: 3000 });
    expect(hits[0].b.length).toBe(4);
  });

  it('却下したものは既定で出ない (誤検出だらけの一覧にしない)', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50 });
    expect(hits.some((h) => h.provenance === 'rejected')).toBe(false);
  });

  it('人が確認したものを先に出す (辞書順だと rejected が先頭に来てしまう)', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50 });
    expect(hits.map((h) => h.provenance)).toEqual(['fixed', 'auto']);
  });

  it('確認済みだけに絞れる', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50, provenance: 'verified' });
    expect(hits.map((h) => h.canvasId)).toEqual([inA]);
  });

  it('却下だけを名指しで引ける (ハードネガティブの抽出)', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50, provenance: 'rejected' });
    expect(hits.length).toBe(1);
    expect(hits[0].provenance).toBe('rejected');
  });

  it('史料で絞れる', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50, sourceId: sourceB.id });
    expect(hits.map((h) => h.sourceId)).toEqual([sourceB.id]);
  });

  it('件数で切れる', async () => {
    expect((await repo.searchCharShapes(project.id, '候', { limit: 1 })).length).toBe(1);
  });

  it('他のプロジェクトは覗けない', async () => {
    const other = await seedProject(repo, 'z');
    await putText(other.canvasId, '候');
    expect((await repo.searchCharShapes(project.id, '候', { limit: 50 })).length).toBe(2);
  });
});

describe('字種の一覧', () => {
  it('出現数の多い順に返し、却下と未読は数えない', async () => {
    await canvasWith(sourceA, 1, '候候候');
    await canvasWith(sourceA, 2, '也也');
    await canvasWith(sourceB, 3, '文', () => 'rejected');
    // 未読 (text = '') は字種にならない
    await repo.addChar(await canvasWith(sourceB, 4, '一'), { b: [1, 2, 3, 4], text: '' }, owner.id);

    const inv = await repo.charInventory(project.id, 10);
    expect(inv).toEqual([
      { text: '候', count: 3 },
      { text: '也', count: 2 },
      { text: '一', count: 1 },
    ]);
  });

  it('確認済みだけの字種も引ける', async () => {
    await canvasWith(sourceA, 1, '候也', (_i, ch) => (ch === '候' ? 'fixed' : 'auto'));
    expect(await repo.charInventory(project.id, 10, { provenance: 'verified' })).toEqual([
      { text: '候', count: 1 },
    ]);
  });
});

describe('語句検索', () => {
  it('前後の文脈付きで拾える', async () => {
    const id = await canvasWith(sourceA, 1, '謹上申候也恐々');

    const hits = await repo.searchPhrase(project.id, '候也', { limit: 10 });
    expect(hits.length).toBe(1);
    expect(hits[0]).toMatchObject({
      canvasId: id,
      match: '候也',
      before: '謹上申',
      after: '恐々',
    });
    expect(hits[0].charIds.length).toBe(2);
    expect(hits[0].boxes.length).toBe(2);
  });

  it('未読の字を挟んだ並びは語として拾わない', async () => {
    // 「候」「(未読)」「也」— 連結すると候也 に見えるが、間が読めていない
    await canvasWith(sourceA, 1, '候 也', (_i, ch) => (ch === ' ' ? 'auto' : 'auto'));
    const canvas = (await repo.listCanvases(sourceA.id)).find((c) => c.label === '1 オモテ')!;
    const chars = await repo.listChars(canvas.id);
    await repo.updateChar(chars[1].id, { text: '' }, owner.id); // 真ん中を未読にする

    expect(await repo.searchPhrase(project.id, '候也', { limit: 10 })).toEqual([]);
  });

  it('却下した字を含む語は既定で出ない', async () => {
    await canvasWith(sourceA, 1, '候也', () => 'rejected');
    expect(await repo.searchPhrase(project.id, '候也', { limit: 10 })).toEqual([]);
  });

  it('確認済みだけに絞ると、半分だけ直した語は出ない', async () => {
    // 「候」だけ人手確認、「也」は未検証。半分だけの語を数えると校訂の進み具合を見誤る
    await canvasWith(sourceA, 1, '候也', (_i, ch) => (ch === '候' ? 'fixed' : 'auto'));
    expect(await repo.searchPhrase(project.id, '候也', { limit: 10, provenance: 'verified' })).toEqual([]);

    await canvasWith(sourceB, 2, '候也', () => 'fixed');
    const hits = await repo.searchPhrase(project.id, '候也', { limit: 10, provenance: 'verified' });
    expect(hits.length).toBe(1);
  });

  it('空の語では引かない', async () => {
    await canvasWith(sourceA, 1, '候也');
    expect(await repo.searchPhrase(project.id, '', { limit: 10 })).toEqual([]);
  });

  it('候補コマが 50 枚を超えても D1 の変数上限に当たらない', async () => {
    // 候補コマの id を IN 句に並べるので、ここが 100 に近づくと
    // `too many SQL variables` になる (PHRASE_CANDIDATE_CANVASES = 50 の根拠)。
    for (let i = 1; i <= 60; i++) await canvasWith(sourceA, i, '候也');

    db.clearQueryLog();
    const hits = await repo.searchPhrase(project.id, '候也', { limit: 100 });

    expect(hits.length).toBe(50); // 候補コマの上限で頭打ちになる
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('件数で打ち切る', async () => {
    for (let i = 1; i <= 5; i++) await canvasWith(sourceA, i, '候也');
    expect((await repo.searchPhrase(project.id, '候也', { limit: 2 })).length).toBe(2);
  });
});

/**
 * 自信度の低い注記の引き当て (docs/CONFIDENCE.md)。
 *
 * 用途は「このコマの中で怪しい文字だけ順に見る」。**判定ではなく見る順番**なので、
 * ここで押さえるのは「低い順に返ること」「人が結論を出したものは返さないこと」の 2 つ。
 */
describe('低信頼の注記', () => {
  let canvasId: string;

  /** 自信度だけを変えた文字を並べる。読み順はそのまま。 */
  async function putScores(id: string, scores: [number, number | null][]): Promise<void> {
    await repo.bulkInsertAnnotations(
      id,
      scores.map(([det, rec], i) => ({
        b: [0, i * 40, 30, i * 40 + 30] as BBox,
        text: '文',
        detScore: det,
        recScore: rec,
        readingOrder: i,
      })),
      [],
      owner.id,
    );
  }

  beforeEach(async () => {
    canvasId = await seedCanvas(repo, project.id, sourceA.id, owner.id, canvasUrl('lc', 1), {
      label: '低信頼',
      sortOrder: 1,
    });
    // det だけ低い / 読みだけ低い / どちらも高い
    await putScores(canvasId, [
      [0.2, 0.9],
      [0.98, 0.05],
      [0.95, 0.99],
    ]);
  });

  it('低い順に返る (怪しい方から順に見られる)', async () => {
    const { chars } = await repo.listLowConfidence(project.id, { limit: 10 });
    expect(chars.map((c) => c.score)).toEqual([0.05, 0.2]);
    // 切り出し表示に要る情報が揃っていること
    expect(chars[0]).toMatchObject({ canvasId, imageWidth: 2000, imageHeight: 3000 });
    expect(chars[0].b.length).toBe(4);
  });

  it('検出と読みの低い方で見る (片方が高いだけで隠れない)', async () => {
    const { chars } = await repo.listLowConfidence(project.id, { limit: 10 });
    // 矩形は 0.98 でも読みが 0.05 の字は先頭に来る。どちらのスコアだったかも返す
    expect(chars[0]).toMatchObject({ score: 0.05, detScore: 0.98, recScore: 0.05 });
    expect(chars[1]).toMatchObject({ score: 0.2, detScore: 0.2, recScore: 0.9 });
  });

  it('目盛りを下げると絞れる (境界ではなく物差し)', async () => {
    const { chars } = await repo.listLowConfidence(project.id, { limit: 10, maxScore: 0.1 });
    expect(chars.map((c) => c.score)).toEqual([0.05]);
    // 範囲外は既定 (0.5) に戻す。SQL に素の値を渡さないため
    expect((await repo.listLowConfidence(project.id, { limit: 10, maxScore: -1 })).chars.length).toBe(2);
  });

  it('人が結論を出した注記は返さない (却下しても det_score は低いままなので)', async () => {
    const chars = await repo.listChars(canvasId);
    await repo.updateChar(chars[0].id, { provenance: 'rejected' }, owner.id); // det 0.2
    await repo.updateChar(chars[1].id, { provenance: 'fixed' }, owner.id); // rec 0.05

    expect((await repo.listLowConfidence(project.id, { limit: 10 })).chars).toEqual([]);
  });

  it('コマで絞れる (このコマの中だけを順に見る)', async () => {
    const other = await canvasWith(sourceB, 9, '候也');
    await putScores(other, [[0.1, 0.1]]);

    const all = await repo.listLowConfidence(project.id, { limit: 10 });
    expect(all.chars.length).toBe(3);
    const here = await repo.listLowConfidence(project.id, { limit: 10, canvasId });
    expect(here.chars.every((c) => c.canvasId === canvasId)).toBe(true);
    expect(here.chars.length).toBe(2);
  });

  it('史料で絞れる', async () => {
    const other = await canvasWith(sourceB, 9, '候');
    await putScores(other, [[0.1, 0.1]]);

    const hits = await repo.listLowConfidence(project.id, { limit: 10, sourceId: sourceB.id });
    expect(hits.chars.map((c) => c.sourceId)).toEqual([sourceB.id]);
  });

  it('花押も低い順に引ける (却下済みは除く)', async () => {
    await repo.addKao(canvasId, { b: [10, 10, 50, 50], detScore: 0.4, provenance: 'auto' }, owner.id);
    await repo.addKao(canvasId, { b: [60, 60, 90, 90], detScore: 0.1, provenance: 'auto' }, owner.id);
    await repo.addKao(
      canvasId,
      { b: [10, 60, 40, 90], detScore: 0.05, provenance: 'rejected', note: '草名' },
      owner.id,
    );

    const { kaos } = await repo.listLowConfidence(project.id, { limit: 10 });
    expect(kaos.map((k) => k.score)).toEqual([0.1, 0.4]);
  });

  it('他のプロジェクトは覗けない', async () => {
    const other = await seedProject(repo, 'lc-z');
    await putScores(other.canvasId, [[0.01, 0.01]]);
    expect((await repo.listLowConfidence(project.id, { limit: 10 })).chars.length).toBe(2);
  });

  it('件数で切れる', async () => {
    expect((await repo.listLowConfidence(project.id, { limit: 1 })).chars.length).toBe(1);
  });
});

describe('花押検索', () => {
  beforeEach(async () => {
    const id = await canvasWith(sourceA, 1, '判');
    await repo.addKao(id, { b: [10, 10, 50, 50], person: '義満', provenance: 'fixed' }, owner.id);
    await repo.addKao(id, { b: [60, 60, 90, 90], person: '義満', provenance: 'auto' }, owner.id);
    await repo.addKao(id, { b: [10, 60, 40, 90], person: '義持', provenance: 'auto' }, owner.id);
    await repo.addKao(id, { b: [70, 10, 99, 40], person: '', provenance: 'rejected', note: '草名' }, owner.id);
  });

  it('人物で引ける', async () => {
    const hits = await repo.searchKaoShapes(project.id, '義満', { limit: 10 });
    expect(hits.length).toBe(2);
    expect(hits.map((h) => h.provenance)).toEqual(['fixed', 'auto']); // 確認済みが先
  });

  it('人物を問わなければ全部返る (却下を除く)', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, { limit: 10 });
    expect(hits.length).toBe(3);
    expect(hits.some((h) => h.provenance === 'rejected')).toBe(false);
  });

  it('却下だけを理由付きで引ける (再学習のハードネガティブ)', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, { limit: 10, provenance: 'rejected' });
    expect(hits.length).toBe(1);
    expect(hits[0].note).toBe('草名');
  });

  it('人物別の件数は、却下と人物未定を数えない', async () => {
    expect(await repo.kaosByPerson(project.id)).toEqual([
      { person: '義満', count: 2 },
      { person: '義持', count: 1 },
    ]);
  });
});

/**
 * 承認 (`canvases.status = 'approved'`) での絞り込み。
 *
 * **`provenance = 'verified'` とは別の軸**で、重ねて掛かる。前者は「誰か 1 人が直した
 * 注記」、後者は「レビュアが目を通したコマ」。学習データを見に行く時に効くのは後者で、
 * 書き出し (`export?approved=1`) と同じ基準でなければ「検索で見た範囲」と
 * 「書き出した範囲」が食い違う。
 */
describe('承認済みのコマだけに絞る', () => {
  let approved: string;
  let pending: string;

  beforeEach(async () => {
    approved = await canvasWith(sourceA, 1, '候也', () => 'fixed');
    pending = await canvasWith(sourceB, 2, '候文', () => 'fixed');
    await repo.setCanvasReview(approved, 'approved', owner.id, owner.id);
  });

  it('字形検索が承認済みのコマだけを返す', async () => {
    const hits = await repo.searchCharShapes(project.id, '候', { limit: 50, approved: true });
    expect(hits.map((h) => h.canvasId)).toEqual([approved]);
    // 既定 (絞らない) では両方出る
    expect((await repo.searchCharShapes(project.id, '候', { limit: 50 })).length).toBe(2);
  });

  it('字種の一覧も承認済みだけを数える', async () => {
    // 同数なので並びは決まらない。見たいのは「未承認のコマの字が混ざらない」こと。
    // 並べ直しに localeCompare を使わない。漢字の順は環境の言語設定で変わり、
    // 手元 (ja) では通るのに CI (en) で落ちる。符号位置で並べれば同じ順になる。
    const inv = await repo.charInventory(project.id, 10, { approved: true });
    expect([...inv].sort((a, b) => (a.text < b.text ? -1 : 1))).toEqual([
      { text: '也', count: 1 },
      { text: '候', count: 1 },
    ]);
  });

  it('語句検索が未承認のコマを候補から落とす', async () => {
    const both = await repo.searchPhrase(project.id, '候', { limit: 50 });
    expect(both.length).toBe(2);
    const only = await repo.searchPhrase(project.id, '候', { limit: 50, approved: true });
    expect(only.map((h) => h.canvasId)).toEqual([approved]);
  });

  it('花押も同じ (検索も人物一覧も同じ範囲になる)', async () => {
    await repo.addKao(approved, { b: [10, 10, 50, 50], person: '義満' }, owner.id);
    await repo.addKao(pending, { b: [10, 10, 50, 50], person: '義満' }, owner.id);
    // 注記を足すと承認が外れるので、承認し直してから引く
    await repo.setCanvasReview(approved, 'approved', owner.id, owner.id);

    const hits = await repo.searchKaoShapes(project.id, '義満', { limit: 10, approved: true });
    expect(hits.map((h) => h.canvasId)).toEqual([approved]);
    // 一覧の数と、そこから開いた結果の数が揃うこと (揃わないと数え違える)
    expect(await repo.kaosByPerson(project.id, { approved: true })).toEqual([
      { person: '義満', count: 1 },
    ]);
  });

  it('承認が外れたコマは範囲から消える', async () => {
    await repo.setCanvasReview(approved, 'in_progress', owner.id, owner.id);
    expect((await repo.searchCharShapes(project.id, '候', { limit: 50, approved: true })).length).toBe(0);
  });

  it('出所の絞り込みと重ねて掛かる (承認済みかつ却下、で探せる)', async () => {
    await repo.addChar(approved, { b: [1, 2, 3, 4], text: '影', provenance: 'rejected' }, owner.id);
    await repo.addChar(pending, { b: [1, 2, 3, 4], text: '影', provenance: 'rejected' }, owner.id);
    await repo.setCanvasReview(approved, 'approved', owner.id, owner.id);

    const hits = await repo.searchCharShapes(project.id, '影', {
      limit: 50,
      provenance: 'rejected',
      approved: true,
    });
    expect(hits.map((h) => h.canvasId)).toEqual([approved]);
  });
});

/**
 * 生成 AI の再検証 (migration 0009)。
 *
 * **判定ではなく材料**なので、`provenance` とは独立した軸として重ねて掛かる。
 * いちばん効く組み合わせは 2 つ:
 *   - `reject` × 人が未確認 … 「機械が違うと言っているのに誰も見ていない」= レビューの入口
 *   - `reject` × `fixed`    … 「機械と人が食い違った」= 検証器を鍛え直す材料
 */
describe('生成 AI の再検証で絞る', () => {
  let canvasId: string;
  let ids: { ngPending: string; ngFixed: string; okPending: string; noMachine: string };

  beforeEach(async () => {
    canvasId = await canvasWith(sourceA, 1, '判');
    const mk = async (
      person: string,
      provenance: Provenance,
      machine: { verdict: 'accept' | 'reject' | 'uncertain'; reason: string } | null,
    ) =>
      (
        await repo.addKao(
          canvasId,
          {
            b: [10, 10, 50, 50],
            person,
            provenance,
            machine: machine ? { ...machine, conf: 0.8, by: 'llm-recheck', at: null } : null,
          },
          owner.id,
        )
      ).id;

    ids = {
      // 機械が「違う」と言っていて、人はまだ見ていない
      ngPending: await mk('未確認', 'imported', { verdict: 'reject', reason: '草名と判断' }),
      // 機械が「違う」と言ったが、人は花押だと確定した ← 食い違い
      ngFixed: await mk('確定', 'fixed', { verdict: 'reject', reason: '草名と判断' }),
      // 機械が「花押だ」と言っていて、人はまだ見ていない
      okPending: await mk('肯定', 'imported', { verdict: 'accept', reason: '位置と数が一致' }),
      // 機械がまだ見ていない
      noMachine: await mk('未検証', 'imported', null),
    };
  });

  it('検証結果が注記に残る (理由と検証者も)', async () => {
    const k = (await repo.listKaos(canvasId)).find((x) => x.id === ids.ngPending)!;
    expect(k.machine).toMatchObject({ verdict: 'reject', reason: '草名と判断', by: 'llm-recheck' });
    // **出所は動かさない。** 機械の意見で自動確定はしない (docs/CONFIDENCE.md §1)
    expect(k.provenance).toBe('imported');
  });

  it('「機械が違うと言っているのに誰も見ていない」で絞れる = レビューの入口', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, {
      limit: 50,
      machineVerdict: 'reject',
      unreviewedOnly: true,
    });
    expect(hits.map((h) => h.kaoId)).toEqual([ids.ngPending]);
  });

  it('機械と人が食い違ったものを引ける (検証器を鍛え直す材料)', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, {
      limit: 50,
      machineVerdict: 'reject',
      provenance: 'fixed',
    });
    expect(hits.map((h) => h.kaoId)).toEqual([ids.ngFixed]);
  });

  it('まだ検証していないものだけを引ける', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, { limit: 50, machineVerdict: 'none' });
    expect(hits.map((h) => h.kaoId)).toEqual([ids.noMachine]);
  });

  it('絞り込まなければ全部返る (既定では効かない)', async () => {
    const hits = await repo.searchKaoShapes(project.id, null, { limit: 50 });
    expect(hits.length).toBe(4);
  });

  it('人が直しても機械の意見は書き換わらない (食い違いが消えない)', async () => {
    // ここが消えると「AI は違うと言ったが人は残した」という対が失われる
    await repo.updateKao(ids.ngPending, { person: '直した', provenance: 'fixed' }, owner.id);
    const k = (await repo.listKaos(canvasId)).find((x) => x.id === ids.ngPending)!;
    expect(k.person).toBe('直した');
    expect(k.machine).toMatchObject({ verdict: 'reject', reason: '草名と判断' });
  });
});
