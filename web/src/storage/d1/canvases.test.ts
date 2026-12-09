/**
 * コマスライスのテスト。
 *
 * 要は **再インポートが冪等であること**。コマ ID はランダムだが、史料の中では
 * (IIIF canvas id、無ければ画像 URL) で 1 枚に決まる。同じ史料を二度取り込んでもコマは増えず、そこに付いた注記も生き残らなければならない。
 * ここが崩れると「取り込み直したら注記が消えた」という取り返しのつかない壊れ方をする。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Repository, Source, User } from '../types';
import { canvasUrl, createTestRepo, makeChars, seedCanvas, seedProject } from '../testing/harness';

let repo: Repository;
let db: ReturnType<typeof createTestRepo>['db'];
let owner: User;
let project: Project;
let source: Source;
let canvasId: string;
let url: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  source = seeded.source;
  canvasId = seeded.canvasId;
  url = seeded.imageUrl;
});

describe('コマの登録', () => {
  it('同じ ID で二度登録しても増えない', async () => {

    const again = await repo.upsertCanvas(
      project.id,
      { id: canvasId, sourceId: source.id, label: '1 オモテ', sortOrder: 0, imageUrl: url, width: 2000, height: 3000 },
      owner.id,
    );
    expect(again).toEqual({ created: false });
    expect((await repo.listCanvases(source.id)).length).toBe(1);
  });

  it('再登録は注記を壊さず、メタだけ差し替えて版を上げる', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(3), [], owner.id);
    const before = await repo.findCanvas(canvasId);

    await repo.upsertCanvas(
      project.id,
      {
        id: canvasId,
        sourceId: source.id,
        label: '1 ウラ',
        sortOrder: 5,
        imageUrl: url,
        thumbUrl: 'https://example.invalid/thumb/0.jpg',
        width: 2001,
        height: 3001,
      },
      owner.id,
    );

    const after = await repo.findCanvas(canvasId);
    expect(after).toMatchObject({ label: '1 ウラ', sortOrder: 5, width: 2001, thumbUrl: 'https://example.invalid/thumb/0.jpg' });
    expect(after!.revision).toBeGreaterThan(before!.revision);
    // 注記は残っている
    expect((await repo.listChars(canvasId)).length).toBe(3);
    expect(after!.nChars).toBe(3);
  });

  it('幅・高さは整数に丸める (注記の座標の基準なので小数を持たせない)', async () => {
    const id = await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('a', 9), {
      width: 1000.6,
      height: 1500.4,
    });
    expect(await repo.findCanvas(id)).toMatchObject({ width: 1001, height: 1500 });
  });

  it('同じ画像を別のプロジェクトが登録しようとしたら断る (黙って奪わない)', async () => {
    // コマ ID は画像の内容だけから決まるので、公開 IIIF を 2 つのプロジェクトが
    // 取り込むと ID がぶつかる。素通ししていた頃は、先に登録した側のコマが
    // 黙って相手の史料へ移り、注記ごと行方不明になっていた。
    const other = await seedProject(repo, 'b');
    await expect(
      repo.upsertCanvas(
        other.project.id,
        { id: canvasId, sourceId: other.source.id, label: '横取り', sortOrder: 0, imageUrl: url, width: 10, height: 10 },
        other.owner.id,
      ),
    ).rejects.toThrow(/another project/);

    // 元のプロジェクトのコマは動いていない
    expect(await repo.findCanvas(canvasId)).toMatchObject({
      projectId: project.id,
      sourceId: source.id,
    });
    expect((await repo.listCanvases(other.source.id)).map((c) => c.id)).toEqual([other.canvasId]);
  });

  it('新しいコマは未着手で始まる', async () => {
    expect(await repo.findCanvas(canvasId)).toMatchObject({ status: 'untouched', nChars: 0, nKaos: 0 });
  });
});

describe('段階と承認印', () => {
  it('承認を伴わない段階の付け替えでは承認印を必ず落とす', async () => {
    await repo.setCanvasReview(canvasId, 'approved', owner.id, owner.id);
    expect(await repo.findCanvas(canvasId)).toMatchObject({ status: 'approved', reviewedBy: owner.id });

    // 編集で作業中に戻った時に承認者名だけ残ると、書き出しの選別が信用できなくなる
    await repo.setCanvasStatus(canvasId, 'in_progress', owner.id);
    expect(await repo.findCanvas(canvasId)).toMatchObject({
      status: 'in_progress',
      reviewedBy: null,
      reviewedAt: null,
    });
  });

  it('版は書き込みのたびに単調増加する (開いている画面が変更を検知できる)', async () => {
    const v0 = await repo.canvasRevision(canvasId);
    await repo.setCanvasStatus(canvasId, 'needs_review', owner.id);
    const v1 = await repo.canvasRevision(canvasId);
    await repo.addChar(canvasId, { b: [1, 2, 3, 4] }, owner.id);
    const v2 = await repo.canvasRevision(canvasId);
    expect(v1).toBeGreaterThan(v0);
    expect(v2).toBeGreaterThan(v1);
  });

  it('無いコマの版は 0 (呼び出し側で分岐しなくて済むように)', async () => {
    expect(await repo.canvasRevision('no-such-canvas')).toBe(0);
  });
});

describe('書き出し用のページング', () => {
  it('カーソルで最後まで舐められる (プロジェクト全体を一度に読まない)', async () => {
    for (let i = 1; i <= 9; i++) {
      await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('a', i), { sortOrder: i });
    }

    const seen: string[] = [];
    let after: string | null = null;
    for (;;) {
      const page: Awaited<ReturnType<Repository['listCanvasPage']>> = await repo.listCanvasPage(
        project.id,
        after,
        4,
      );
      if (!page.length) break;
      seen.push(...page.map((c) => c.id));
      after = page[page.length - 1].id;
    }

    expect(seen.length).toBe(10); // seedProject の 1 枚 + 9 枚
    expect(new Set(seen).size).toBe(10); // 重複も取りこぼしも無い
    expect([...seen].sort()).toEqual(seen); // id 順で進む
  });

  it('他のプロジェクトのコマは混ざらない', async () => {
    const other = await seedProject(repo, 'b');
    const page = await repo.listCanvasPage(project.id, null, 100);
    expect(page.map((c) => c.projectId)).toEqual([project.id]);
    expect(page.some((c) => c.id === other.canvasId)).toBe(false);
  });
});

describe('コマの削除', () => {
  it('注記と控えも一緒に消す (孤児を残さない)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(3), [{ b: [1, 2, 3, 4] }], owner.id);
    await repo.takeSnapshot(canvasId, 'import', owner.id);

    await repo.deleteCanvas(canvasId);

    expect(await repo.findCanvas(canvasId)).toBeNull();
    expect((await repo.listChars(canvasId)).length).toBe(0);
    expect((await repo.listKaos(canvasId)).length).toBe(0);
    expect((await repo.listSnapshots(canvasId, 10)).length).toBe(0);
  });
});

/**
 * 一覧の重さ対策 (docs/TODO.md K)。
 *
 * **実データ（史料 123 件 / コマ 393 枚）で詰まった**ところ。素直に書くと
 * 史料ごとに `listCanvases` を呼ぶので、史料の数だけ問い合わせが飛び、
 * 全コマのサムネイルを 1 画面に並べることになる。
 */
describe('一覧を引く量を抑える', () => {
  let s1: string;
  let s2: string;

  beforeEach(async () => {
    // 外側の beforeEach が source にコマを 1 枚入れているので、
    // 枚数を数えるテストは**自分で作った史料**だけを使う（数が混ざらないように）。
    s1 = (await repo.createSource({ projectId: project.id, title: '史料 P' })).id;
    s2 = (await repo.createSource({ projectId: project.id, title: '史料 Q' })).id;
    for (let i = 0; i < 9; i++) {
      await seedCanvas(repo, project.id, s1, owner.id, canvasUrl('pv-a', i), { sortOrder: i });
    }
    for (let i = 0; i < 4; i++) {
      await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('pv-b', i), { sortOrder: i });
    }
  });

  it('史料ごとに先頭 N 枚だけを 1 回で引ける', async () => {
    const previews = await repo.listCanvasPreviews(project.id, 3);
    const bySource = new Map<string, number>();
    for (const c of previews) bySource.set(c.sourceId, (bySource.get(c.sourceId) ?? 0) + 1);

    // 史料 P は 9 枚あるが 3 枚まで。史料 Q は 4 枚あるが 3 枚まで。
    expect(bySource.get(s1)).toBe(3);
    expect(bySource.get(s2)).toBe(3);
    // 最初のコマは並び順の先頭 (sort_order) であること
    expect(previews.filter((c) => c.sourceId === s1)[0].sortOrder).toBe(0);
  });

  it('枚数が N 未満の史料も落ちない', async () => {
    const previews = await repo.listCanvasPreviews(project.id, 20);
    expect(previews.filter((c) => c.sourceId === s2).length).toBe(4);
  });

  it('他のプロジェクトのコマは混ざらない', async () => {
    const other = await seedProject(repo, 'zz');
    await seedCanvas(repo, other.project.id, other.source.id, other.owner.id, canvasUrl('pv-z', 0));
    const previews = await repo.listCanvasPreviews(project.id, 5);
    expect(previews.some((c) => c.sourceId === other.source.id)).toBe(false);
  });

  it('史料の中はページ送りで引ける (総数も返る)', async () => {
    const p1 = await repo.listCanvasesPage(s1, 0, 4);
    expect(p1.canvases.length).toBe(4);
    expect(p1.total).toBe(9); // 何ページあるかを出すために総数が要る
    expect(p1.canvases[0].sortOrder).toBe(0);

    const p3 = await repo.listCanvasesPage(s1, 8, 4);
    expect(p3.canvases.length).toBe(1); // 端数のページ
    expect(p3.canvases[0].sortOrder).toBe(8);
  });

  it('範囲外のページは空で返る (落ちない)', async () => {
    const out = await repo.listCanvasesPage(s1, 999, 4);
    expect(out.canvases).toEqual([]);
    expect(out.total).toBe(9);
  });
});

/**
 * エディタの「前へ / 次へ」(docs/TODO.md K)。
 *
 * **1 枚直したら次へ進みたい。** 一覧へ戻って選び直すのは、300 枚あると
 * それだけで作業にならない。全件を読まずに前後 1 枚ずつを SQL で決める。
 */
describe('前後のコマ', () => {
  let ids: string[];
  let sid: string;

  beforeEach(async () => {
    sid = (await repo.createSource({ projectId: project.id, title: '史料 N' })).id;
    ids = [];
    for (let i = 0; i < 3; i++) {
      ids.push(await seedCanvas(repo, project.id, sid, owner.id, canvasUrl('nb', i), { sortOrder: i }));
    }
  });

  it('真ん中のコマは前後とも返る', async () => {
    const n = await repo.neighborCanvases(ids[1]);
    expect(n.prev?.id).toBe(ids[0]);
    expect(n.next?.id).toBe(ids[2]);
  });

  it('端では片方が null (行き止まりが分かる)', async () => {
    expect((await repo.neighborCanvases(ids[0])).prev).toBeNull();
    expect((await repo.neighborCanvases(ids[2])).next).toBeNull();
  });

  it('他の史料へはまたがない', async () => {
    // 別の史料の隣を返してしまうと、直している史料から知らぬ間に出てしまう
    const other = (await repo.createSource({ projectId: project.id, title: '史料 M' })).id;
    await seedCanvas(repo, project.id, other, owner.id, canvasUrl('nb-other', 0), { sortOrder: 0 });
    expect((await repo.neighborCanvases(ids[2])).next).toBeNull();
  });

  it('並び順が同じならラベルで決着する (順序が揺れない)', async () => {
    const s2 = (await repo.createSource({ projectId: project.id, title: '史料 T' })).id;
    const a = await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('tie', 1), { sortOrder: 0, label: 'a' });
    const b = await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('tie', 2), { sortOrder: 0, label: 'b' });
    expect((await repo.neighborCanvases(a)).next?.id).toBe(b);
    expect((await repo.neighborCanvases(b)).prev?.id).toBe(a);
  });

  it('無いコマを聞かれても落ちない', async () => {
    expect(await repo.neighborCanvases('no-such')).toEqual({ prev: null, next: null });
  });

  it('次の史料の最初のコマ (帖の最後の頁の【續…頁】の行き先)', async () => {
    // 後から作った史料は並びが後ろになる。その中で並びが最初のコマを返す
    const s2 = (await repo.createSource({ projectId: project.id, title: '史料 次' })).id;
    await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('ns', 1), { sortOrder: 1, label: '2' });
    const first = await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('ns', 0), { sortOrder: 0, label: '1' });
    const n = await repo.firstCanvasOfNextSource(ids[2]);
    expect(n?.id).toBe(first);
    expect(n?.imageUrl).toBe(canvasUrl('ns', 0));
    // 最後の史料なら null
    expect(await repo.firstCanvasOfNextSource(first)).toBeNull();
    expect(await repo.firstCanvasOfNextSource('no-such')).toBeNull();
  });
});

/**
 * まとめて段階を動かす (docs/TODO.md K)。
 *
 * **実運用で最初にやることがこれ** — 機械が付けた数百コマを「専門家に見てほしい」
 * 状態にする。1 枚ずつ押させるのは続かない。
 * 危ないのは**動かしすぎ**なので、そこを固定する。
 */
describe('まとめて段階を動かす', () => {
  let s1: string;
  let s2: string;
  let inS1: string[];

  beforeEach(async () => {
    s1 = (await repo.createSource({ projectId: project.id, title: '史料 X' })).id;
    s2 = (await repo.createSource({ projectId: project.id, title: '史料 Y' })).id;
    inS1 = [];
    for (let i = 0; i < 3; i++) {
      inS1.push(await seedCanvas(repo, project.id, s1, owner.id, canvasUrl('bulk-a', i), { sortOrder: i }));
    }
    await seedCanvas(repo, project.id, s2, owner.id, canvasUrl('bulk-b', 0), { sortOrder: 0 });
  });

  it('未着手だけをまとめて確認待ちにできる', async () => {
    // 外側の beforeEach も 1 枚作っているので、件数は「動かす前に未着手だった数」で見る
    const before = [
      ...(await repo.listCanvases(s1)),
      ...(await repo.listCanvases(s2)),
      ...(await repo.listCanvases(source.id)),
    ].filter((c) => c.status === 'untouched').length;

    const n = await repo.bulkSetCanvasStatus({
      projectId: project.id,
      to: 'needs_review',
      from: 'untouched',
      userId: owner.id,
    });
    expect(n).toBe(before);
    expect((await repo.findCanvas(inS1[0]))?.status).toBe('needs_review');
  });

  it('史料で絞れる (他の史料は動かない)', async () => {
    const n = await repo.bulkSetCanvasStatus({
      projectId: project.id,
      sourceId: s1,
      to: 'needs_review',
      from: 'untouched',
      userId: owner.id,
    });
    expect(n).toBe(3);
    const other = (await repo.listCanvases(s2))[0];
    expect(other.status).toBe('untouched');
  });

  it('from を指定すれば、既に承認したコマを引き戻さない', async () => {
    // **いちばん危ない事故がこれ。** 承認を無条件に消すと取り返しがつかない
    await repo.setCanvasReview(inS1[0], 'approved', owner.id, owner.id);
    await repo.bulkSetCanvasStatus({
      projectId: project.id,
      to: 'needs_review',
      from: 'untouched',
      userId: owner.id,
    });
    expect((await repo.findCanvas(inS1[0]))?.status).toBe('approved');
    expect((await repo.findCanvas(inS1[1]))?.status).toBe('needs_review');
  });

  it('既にその段階のコマは触らない (revision を無意味に進めない)', async () => {
    await repo.bulkSetCanvasStatus({ projectId: project.id, to: 'needs_review', from: 'untouched', userId: owner.id });
    const before = await repo.findCanvas(inS1[0]);
    const n = await repo.bulkSetCanvasStatus({ projectId: project.id, to: 'needs_review', userId: owner.id });
    expect(n).toBe(0);
    expect((await repo.findCanvas(inS1[0]))?.revision).toBe(before?.revision);
  });

  it('承認印は落ちる (誰も見ていない中身に承認者名が残らない)', async () => {
    await repo.setCanvasReview(inS1[0], 'approved', owner.id, owner.id);
    await repo.bulkSetCanvasStatus({ projectId: project.id, to: 'in_progress', from: 'approved', userId: owner.id });
    const c = await repo.findCanvas(inS1[0]);
    expect(c?.status).toBe('in_progress');
    expect(c?.reviewedBy).toBeNull();
  });

  it('他のプロジェクトには効かない', async () => {
    const other = await seedProject(repo, 'bulkz');
    await repo.bulkSetCanvasStatus({ projectId: project.id, to: 'needs_review', from: 'untouched', userId: owner.id });
    expect((await repo.findCanvas(other.canvasId))?.status).toBe('untouched');
  });
});

/**
 * 次に見るべき写真 (2026-09-28)。写真の枠を見終えたら、まだ見ていない枠のある写真へ一手で移る。
 */
describe('まだ見ていない枠のある次のコマ', () => {
  let ids: string[];
  const box: [number, number, number, number] = [0, 0, 10, 10];

  beforeEach(async () => {
    const sid = (await repo.createSource({ projectId: project.id, title: '史料 C' })).id;
    ids = [];
    for (let i = 0; i < 4; i++) {
      ids.push(await seedCanvas(repo, project.id, sid, owner.id, canvasUrl('chk', i), { sortOrder: i }));
    }
    // 0: 未確認あり / 1: 確認済みだけ / 2: 却下だけ / 3: 取り込んだまま
    await repo.addKao(ids[0], { b: box, person: '柱', provenance: 'auto' }, owner.id);
    await repo.addKao(ids[1], { b: box, person: '柱', provenance: 'fixed' }, owner.id);
    await repo.addKao(ids[2], { b: box, person: '柱', provenance: 'rejected', note: '重複' }, owner.id);
    await repo.addKao(ids[3], { b: box, person: '柱', provenance: 'imported' }, owner.id);
  });

  it('見終えたコマを飛ばして後ろを探す', async () => {
    expect((await repo.nextCanvasToCheck(ids[0]))?.id).toBe(ids[3]);
    expect((await repo.nextCanvasToCheck(ids[1]))?.id).toBe(ids[3]);
  });

  it('後ろに無ければ先頭から探す', async () => {
    expect((await repo.nextCanvasToCheck(ids[3]))?.id).toBe(ids[0]);
  });

  it('自分しか残っていなければ null', async () => {
    const sid = (await repo.createSource({ projectId: project.id, title: '史料 D' })).id;
    const only = await seedCanvas(repo, project.id, sid, owner.id, canvasUrl('chk-only', 0));
    await repo.addKao(only, { b: box, person: '柱', provenance: 'auto' }, owner.id);
    expect(await repo.nextCanvasToCheck(only)).toBeNull();
    expect(await repo.nextCanvasToCheck('no-such')).toBeNull();
  });
});

/**
 * 「続きから」で開くコマ (トップ以外の画面の入口)。承認済みでない最初のコマを 1 件だけ返す。
 */
describe('承認済みでない最初のコマ', () => {
  it('並びの先頭から、承認済みを飛ばして返す', async () => {
    const s = (await repo.createSource({ projectId: project.id, title: '史料 N' })).id;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push(await seedCanvas(repo, project.id, s, owner.id, canvasUrl('nx', i), { sortOrder: i }));
    }
    await repo.setCanvasStatus(ids[0], 'approved', owner.id);
    expect(await repo.firstUnapprovedCanvas(project.id, s)).toBe(ids[1]);

    // 確認待ちは「未承認」なので飛ばさない
    await repo.setCanvasStatus(ids[1], 'needs_review', owner.id);
    expect(await repo.firstUnapprovedCanvas(project.id, s)).toBe(ids[1]);
  });

  it('史料を渡すとその史料の中だけで探す。渡さなければプロジェクト全体 (先頭の史料から)', async () => {
    const s = (await repo.createSource({ projectId: project.id, title: '史料 M' })).id;
    const inS = await seedCanvas(repo, project.id, s, owner.id, canvasUrl('nm', 0));
    // 外側の beforeEach が source に入れた 1 枚は承認済みにする
    await repo.setCanvasStatus(canvasId, 'approved', owner.id);
    expect(await repo.firstUnapprovedCanvas(project.id)).toBe(inS);
    expect(await repo.firstUnapprovedCanvas(project.id, source.id)).toBeNull();
    expect(await repo.firstUnapprovedCanvas(project.id, s)).toBe(inS);
  });

  it('全部承認済みなら null。他のプロジェクトのコマは混ざらない', async () => {
    await repo.setCanvasStatus(canvasId, 'approved', owner.id);
    const other = await seedProject(repo, 'nz');
    expect(await repo.firstUnapprovedCanvas(project.id)).toBeNull();
    expect(await repo.firstUnapprovedCanvas(other.project.id)).toBe(other.canvasId);
  });

  it('コマが 1 枚も無いプロジェクトも null', async () => {
    const p = await repo.createProject(owner.id, '空', '');
    expect(await repo.firstUnapprovedCanvas(p.id)).toBeNull();
  });
});

describe('変更の取り出し (listCanvasChanges / 0027 のトリガ)', () => {
  it('コマを消すと削除の記録が残り、(t, id) の順に生きているコマと混ざって返る', async () => {
    const other = await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('changes', 1), { label: '2' });
    const all = await repo.listCanvasChanges(project.id, null, null, 10);
    expect(all.map((c) => c.id).sort()).toEqual([canvasId, other].sort());
    expect(all.every((c) => !c.deleted)).toBe(true);

    await repo.deleteCanvas(other);
    const after = await repo.listCanvasChanges(project.id, null, null, 10);
    const gone = after.find((c) => c.id === other);
    expect(gone).toMatchObject({ deleted: true });
    // トリガの時刻は canvases.updated_at と同じ形（文字列のまま比べられる）
    expect(gone!.t).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(after.map((c) => c.t)).toEqual([...after.map((c) => c.t)].sort());
  });

  it('同じ時刻のコマは id 順。カーソル (t, id) の続きから、取りこぼしも重複もなく進める', async () => {
    const ids = [canvasId];
    for (let i = 1; i < 5; i++) ids.push(await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('ties', i)));
    const T = '2026-11-12T05:00:00.000Z';
    await db.prepare('UPDATE canvases SET updated_at = ? WHERE project_id = ?').bind(T, project.id).run();
    await db
      .prepare(`INSERT INTO canvas_tombstones (canvas_id, project_id, deleted_at) VALUES ('zz-deleted', ?, ?)`)
      .bind(project.id, T)
      .run();

    const sorted = [...ids, 'zz-deleted'].sort();
    const walked: string[] = [];
    let after: { t: string; id: string } | null = null;
    for (let n = 0; n < 10; n++) {
      const page: Awaited<ReturnType<Repository['listCanvasChanges']>> = await repo.listCanvasChanges(project.id, null, after, 2);
      walked.push(...page.map((c) => c.id));
      if (page.length < 2) break;
      const last = page[page.length - 1];
      after = { t: last.t, id: last.id };
    }
    expect(walked).toEqual(sorted);

    // since は以上（含む）。1 ミリ秒後なら空
    expect(await repo.listCanvasChanges(project.id, T, null, 10)).toHaveLength(6);
    expect(await repo.listCanvasChanges(project.id, '2026-11-12T05:00:00.001Z', null, 10)).toHaveLength(0);
  });

  it('消してから同じ id で入れ直したコマは、生きているものだけが返る。他のプロジェクトの記録は混ざらない', async () => {
    await repo.deleteCanvas(canvasId);
    await seedCanvas(repo, project.id, source.id, owner.id, url, { id: canvasId });
    const r = await repo.listCanvasChanges(project.id, null, null, 10);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: canvasId, deleted: false });

    const o2 = await seedProject(repo, 'other');
    await repo.deleteCanvas(o2.canvasId);
    expect((await repo.listCanvasChanges(project.id, null, null, 10)).map((c) => c.id)).toEqual([canvasId]);
    // プロジェクトごと消せば、削除の記録も残さない
    await repo.deleteProject(o2.project.id);
    const left = await db.prepare('SELECT COUNT(*) AS n FROM canvas_tombstones WHERE project_id = ?').bind(o2.project.id).first<{ n: number }>();
    expect(left!.n).toBe(0);
  });
});
