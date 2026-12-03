/**
 * 史料スライスのテスト。
 *
 * `ensureSource` の「同名なら再利用」が要。ここが効かないと、CLI で取り込み直すたびに
 * 同じ史料が増殖し、コマ (ID は決定的なので増えない) が新しい史料へ移り続ける。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Repository, User } from '../types';
import { canvasUrl, createTestRepo, makeChars, seedCanvas, seedProject } from '../testing/harness';

let repo: Repository;
let owner: User;
let project: Project;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
});

describe('史料の登録', () => {
  it('並び順はプロジェクトごとに 0 から詰めて振る', async () => {
    const b = await repo.createSource({ projectId: project.id, title: '史料 B' });
    const c = await repo.createSource({ projectId: project.id, title: '史料 C' });
    expect([b.sortOrder, c.sortOrder]).toEqual([1, 2]); // seedProject の 1 本目が 0

    const other = await seedProject(repo, 'b');
    const d = await repo.createSource({ projectId: other.project.id, title: '史料 D' });
    expect(d.sortOrder).toBe(1); // 別プロジェクトの連番に引きずられない
  });

  it('取り込み元の情報を持てる', async () => {
    const s = await repo.createSource({
      projectId: project.id,
      title: 'IIIF から',
      sourceUrl: 'https://example.invalid/manifest.json',
      sourceType: 'iiif',
      importedFrom: 'manifest.json',
    });
    expect(await repo.findSource(s.id)).toMatchObject({
      sourceType: 'iiif',
      sourceUrl: 'https://example.invalid/manifest.json',
      importedFrom: 'manifest.json',
    });
  });

  it('同名があれば作らずに使い回す (再インポートで史料が増殖しない)', async () => {
    const first = await repo.ensureSource(project.id, '再取り込み', 'batch.jsonl');
    const second = await repo.ensureSource(project.id, '再取り込み', 'batch.jsonl');
    expect(second.id).toBe(first.id);
    expect((await repo.listSources(project.id)).filter((s) => s.title === '再取り込み').length).toBe(1);
  });

  it('同名でもプロジェクトが違えば別物', async () => {
    const other = await seedProject(repo, 'b');
    const a = await repo.ensureSource(project.id, '同じ題', null);
    const b = await repo.ensureSource(other.project.id, '同じ題', null);
    expect(b.id).not.toBe(a.id);
  });

  it('無い ID は null', async () => {
    expect(await repo.findSource('no-such-source')).toBeNull();
  });
});

describe('一覧の集計', () => {
  it('コマ数・承認済み・承認待ちを数えて返す (レビュー待ち行列の長さ)', async () => {
    const source = (await repo.listSources(project.id))[0];
    const ids = [] as string[];
    for (let i = 1; i <= 3; i++) {
      ids.push(await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('a', i), { sortOrder: i }));
    }
    await repo.setCanvasReview(ids[0], 'approved', owner.id, owner.id);
    await repo.setCanvasStatus(ids[1], 'needs_review', owner.id);

    const [s] = await repo.listSources(project.id);
    expect(s).toMatchObject({ nCanvases: 4, nDone: 1, nReview: 1 }); // seedProject の 1 枚を含む
  });

  it('並び順どおりに返る', async () => {
    await repo.createSource({ projectId: project.id, title: '史料 B' });
    await repo.createSource({ projectId: project.id, title: '史料 C' });
    expect((await repo.listSources(project.id)).map((s) => s.title)).toEqual([
      '史料 A',
      '史料 B',
      '史料 C',
    ]);
  });
});

describe('史料の削除', () => {
  it('配下のコマと注記も消える', async () => {
    const source = (await repo.listSources(project.id))[0];
    const canvasId = await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('a', 7));
    await repo.bulkInsertAnnotations(canvasId, makeChars(2), [{ b: [1, 2, 3, 4] }], owner.id);

    await repo.deleteSource(source.id);

    expect(await repo.findSource(source.id)).toBeNull();
    expect(await repo.findCanvas(canvasId)).toBeNull();
    expect((await repo.listChars(canvasId)).length).toBe(0);
    expect((await repo.listKaos(canvasId)).length).toBe(0);
  });

  it('他の史料のコマは巻き添えにしない', async () => {
    const a = (await repo.listSources(project.id))[0];
    const b = await repo.createSource({ projectId: project.id, title: '史料 B' });
    const keep = await seedCanvas(repo, project.id, b.id, owner.id, canvasUrl('a', 8));

    await repo.deleteSource(a.id);

    expect(await repo.findCanvas(keep)).not.toBeNull();
  });
});

/**
 * プロジェクト画面の史料一覧 (docs/TODO.md K)。
 *
 * 史料 123 件を 1 画面に並べていて、目当ての史料はスクロールでしか探せなかった。
 * 段階は重ならないこと、件数は段階の絞り込みの前に数えることが要。
 */
describe('史料一覧の絞り込みとページ送り', () => {
  async function addSource(title: string, statuses: ('untouched' | 'in_progress' | 'needs_review' | 'approved')[]) {
    const s = await repo.createSource({ projectId: project.id, title });
    for (let i = 0; i < statuses.length; i++) {
      const id = await seedCanvas(repo, project.id, s.id, owner.id, canvasUrl(`${title}-${i}`, i), { sortOrder: i });
      if (statuses[i] !== 'untouched') await repo.setCanvasStatus(id, statuses[i], owner.id);
    }
    return s;
  }

  beforeEach(async () => {
    // seedProject の「史料 A」（未着手 1 枚）に加えて
    await addSource('一乗書状', ['approved', 'approved']);
    await addSource('二階堂時藤書状', ['approved', 'needs_review', 'untouched']);
    await addSource('二階堂道顕書状', ['in_progress', 'untouched']);
    await addSource('空の史料', []);
  });

  it('段階は重ならず、強い方で決まる', async () => {
    const { counts, total } = await repo.listSourcesPage(project.id, { offset: 0, limit: 50 });
    // 確認待ちと承認済みが混ざる史料は「確認待ち」、空の史料は「未着手」
    expect(counts).toEqual({ untouched: 2, in_progress: 1, needs_review: 1, done: 1 });
    expect(total).toBe(5);
  });

  it('段階で絞れる', async () => {
    const out = await repo.listSourcesPage(project.id, { stage: 'needs_review', offset: 0, limit: 50 });
    expect(out.sources.map((s) => s.title)).toEqual(['二階堂時藤書状']);
    expect(out.total).toBe(1);
    expect(out.sources[0]).toMatchObject({ nCanvases: 3, nDone: 1, nReview: 1 });
  });

  it('名前で絞ると、段階ごとの件数も名前の絞り込みを受ける', async () => {
    const out = await repo.listSourcesPage(project.id, { q: '二階堂', offset: 0, limit: 50 });
    expect(out.sources.map((s) => s.title)).toEqual(['二階堂時藤書状', '二階堂道顕書状']);
    expect(out.counts).toEqual({ untouched: 0, in_progress: 1, needs_review: 1, done: 0 });
  });

  it('% や _ は字として探す', async () => {
    await addSource('断簡_1', []);
    const out = await repo.listSourcesPage(project.id, { q: '_', offset: 0, limit: 50 });
    expect(out.sources.map((s) => s.title)).toEqual(['断簡_1']);
    expect((await repo.listSourcesPage(project.id, { q: '%', offset: 0, limit: 50 })).total).toBe(0);
  });

  it('ページ送りは並び順どおりで、範囲外でも総数が返る', async () => {
    const p1 = await repo.listSourcesPage(project.id, { offset: 0, limit: 2 });
    const p3 = await repo.listSourcesPage(project.id, { offset: 4, limit: 2 });
    expect(p1.sources.map((s) => s.title)).toEqual(['史料 A', '一乗書状']);
    expect(p3.sources.map((s) => s.title)).toEqual(['空の史料']);
    const out = await repo.listSourcesPage(project.id, { offset: 99, limit: 2 });
    expect(out.sources).toEqual([]);
    expect(out.total).toBe(5);
  });

  it('他のプロジェクトの史料は混ざらない', async () => {
    await seedProject(repo, 'zz');
    expect((await repo.listSourcesPage(project.id, { offset: 0, limit: 50 })).total).toBe(5);
  });

  it('サムネイルは表示中の史料の分だけ引ける', async () => {
    const { sources } = await repo.listSourcesPage(project.id, { offset: 0, limit: 2 });
    const previews = await repo.listCanvasPreviews(project.id, 1, sources.map((s) => s.id));
    expect(new Set(previews.map((c) => c.sourceId))).toEqual(new Set(sources.map((s) => s.id)));
    expect(await repo.listCanvasPreviews(project.id, 1, [])).toEqual([]);
  });
});

/**
 * 書誌メタデータの項目での絞り込み (migrations/0014)。
 *
 * 項目は史料ごとに自由で、同じ項目名が繰り返されることもある（1 つの史料に
 * 成立の違う文書がまとまっている）。件数は「その項目の値を持つ史料の数」で、
 * 同じ史料を 2 度数えない。
 */
describe('書誌メタデータの項目で絞り込む', () => {
  async function withMeta(title: string, entries: [string, string][]) {
    const s = await repo.createSource({ projectId: project.id, title });
    await repo.writeMetadata([
      {
        kind: 'source',
        id: s.id,
        metadata: JSON.stringify({ metadata: entries.map(([label, value]) => ({ label, value })), links: [] }),
      },
    ]);
    return s;
  }

  beforeEach(async () => {
    await withMeta('金沢貞顕書状', [['成立', '鎌倉時代後期'], ['成立', '鎌倉時代末期'], ['成立', '鎌倉時代後期'], ['形状', '切紙']]);
    await withMeta('徳儉書状', [['成立', '鎌倉時代後期'], ['形状', '竪紙']]);
    await withMeta('円了書状', [['形状', '竪紙']]);
  });

  const facets = ['成立', '形状'];

  it('値ごとの件数は史料の数で、同じ史料を 2 度数えない', async () => {
    const out = await repo.listSourcesPage(project.id, { facets, offset: 0, limit: 50 });
    expect(out.facets).toEqual([
      { label: '成立', values: [{ value: '鎌倉時代後期', n: 2 }, { value: '鎌倉時代末期', n: 1 }] },
      { label: '形状', values: [{ value: '竪紙', n: 2 }, { value: '切紙', n: 1 }] },
    ]);
  });

  it('項目で絞ると、他の項目と段階の件数は絞り込みを受け、自分の項目は受けない', async () => {
    const out = await repo.listSourcesPage(project.id, {
      facets,
      filters: [{ label: '形状', value: '竪紙' }],
      offset: 0,
      limit: 50,
    });
    expect(out.sources.map((s) => s.title)).toEqual(['徳儉書状', '円了書状']);
    expect(out.facets[0].values).toEqual([{ value: '鎌倉時代後期', n: 1 }]);
    expect(out.facets[1].values).toEqual([{ value: '竪紙', n: 2 }, { value: '切紙', n: 1 }]);
    expect(out.counts.untouched).toBe(2);
  });

  it('複数の項目は両方を満たすものだけ', async () => {
    const out = await repo.listSourcesPage(project.id, {
      facets,
      filters: [
        { label: '成立', value: '鎌倉時代後期' },
        { label: '形状', value: '切紙' },
      ],
      offset: 0,
      limit: 50,
    });
    expect(out.sources.map((s) => s.title)).toEqual(['金沢貞顕書状']);
    // 行に添える値は、選んだ項目のものだけを重複なしで
    expect(out.facetValues[out.sources[0].id]).toEqual([
      { label: '成立', value: '鎌倉時代後期' },
      { label: '成立', value: '鎌倉時代末期' },
      { label: '形状', value: '切紙' },
    ]);
  });

  it('メタデータの無い史料は、項目で絞らなければ一覧に出る', async () => {
    const out = await repo.listSourcesPage(project.id, { facets, offset: 0, limit: 50 });
    expect(out.total).toBe(4); // seedProject の「史料 A」を含む
  });

  it('項目名の一覧は、その項目を持つ史料の数つき', async () => {
    expect(await repo.listSourceMetadataLabels(project.id)).toEqual([
      { label: '形状', n: 3 },
      { label: '成立', n: 2 },
    ]);
  });

  it('プロジェクトに絞り込み項目を保存できる', async () => {
    expect((await repo.findProject(project.id))!.facets).toEqual([]);
    await repo.updateProject(project.id, { facets: ['形状', '成立'] });
    expect((await repo.findProject(project.id))!.facets).toEqual(['形状', '成立']);
  });
});

/** 項目定義の「今ある項目から足す」の候補 (migrations/0018)。画像（コマ）の資料情報から集める。 */
describe('コマの資料情報の項目名', () => {
  it('その項目を持つコマの数つき。同じコマの繰り返しは 1 と数える', async () => {
    const s = await repo.createSource({ projectId: project.id, title: '歴代亀鑑' });
    const a = await seedCanvas(repo, project.id, s.id, owner.id, canvasUrl('fields', 1));
    const b = await seedCanvas(repo, project.id, s.id, owner.id, canvasUrl('fields', 2));
    const meta = (entries: [string, string][]) =>
      JSON.stringify({ metadata: entries.map(([label, value]) => ({ label, value })), links: [] });
    await repo.writeMetadata([
      { kind: 'canvas', id: a, metadata: meta([['文書名', '源頼朝下文'], ['差出', '源頼朝'], ['差出', '北条時政']]) },
      { kind: 'canvas', id: b, metadata: meta([['文書名', '北条時政書状']]) },
    ]);
    expect(await repo.listCanvasMetadataLabels(project.id)).toEqual([
      { label: '文書名', n: 2 },
      { label: '差出', n: 1 },
    ]);
  });
});

describe('題名の順に並べ直す', () => {
  it('数字は数として比べ、動いた史料の数を返す。もう並んでいれば 0', async () => {
    // seedProject の 1 本目の題名を、後から入れたものより後ろに来る名前にする
    const first = (await repo.listSources(project.id))[0];
    await repo.createSource({ projectId: project.id, title: '10 さか木' });
    await repo.createSource({ projectId: project.id, title: '02 ははきぎ' });
    await repo.createSource({ projectId: project.id, title: '1 きりつぼ' });
    const moved = await repo.sortSourcesByTitle(project.id);
    expect(moved).toBeGreaterThan(0);
    const titles = (await repo.listSources(project.id)).map((s) => s.title);
    expect(titles.slice(0, 3)).toEqual(['1 きりつぼ', '02 ははきぎ', '10 さか木']);
    expect(titles).toContain(first.title);
    expect(await repo.sortSourcesByTitle(project.id)).toBe(0);
  });
});
