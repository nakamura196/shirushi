/**
 * 控え (スナップショット) スライスのテスト。
 *
 * ここは**復元の SQL が D1 のバインド変数上限ぎりぎりで組まれている**のが要点。
 * 復元は chars 20 列 × 5 行 = 100 個で 1 文にしてある (上限 100)。1 行増やすと 120 個になり、
 * **控えは取れるのに戻せない**という、いちばん気付きにくい壊れ方をする。
 * 素の SQLite では通ってしまうので、この harness でしか止められない。
 *
 * もう 1 つの要点は `auto_*` (モデルの元の値) が控え → 復元で残ること。
 * ここが落ちると、取り消しという安全機能が**教師データを不可逆に消す**。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { FakeD1Database } from '../testing/d1-fake';
import { D1_MAX_BOUND_PARAMS } from '../testing/d1-fake';
import type { Repository } from '../types';
import { createTestRepo, makeChars, seedProject } from '../testing/harness';

let repo: Repository;
let db: FakeD1Database;
let canvasId: string;
let userId: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  const seeded = await seedProject(repo);
  canvasId = seeded.canvasId;
  userId = seeded.owner.id;
});

describe('控えと復元', () => {
  it('再推論を取り消せる (控えの時点に戻る)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(3, (i) => `元${i}`), [{ b: [1, 2, 3, 4], person: '義満' }], userId);

    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    expect(snap).toMatchObject({ canvasId, kind: 'infer', nChars: 3, nKaos: 1 });

    await repo.replaceMachineChars(
      canvasId,
      makeChars(5, () => '別'),
      { detector: 'd', recognizer: null, method: 'm' },
      userId,
    );
    expect((await repo.listChars(canvasId)).length).toBe(5);

    const restored = await repo.restoreSnapshot(snap!.id, userId);
    expect(restored).toEqual({ chars: 3, kaos: 1 });

    const chars = await repo.listChars(canvasId);
    expect(chars.map((c) => c.text)).toEqual(['元0', '元1', '元2']);
    // 詰め直した値が元のまま戻っていること (位置固定の配列で持つので並びを間違えやすい)
    expect(chars[0]).toMatchObject({ provenance: 'auto', detScore: 0.9, readingOrder: 0 });
    expect((await repo.listKaos(canvasId))[0]).toMatchObject({ person: '義満' });
    expect(await repo.findCanvas(canvasId)).toMatchObject({ nChars: 3, nKaos: 1 });
  });

  it('復元の文は 100 個の変数に収まる (chars は 20 列 × 5 行 = 100)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(100), [], userId);
    const snap = await repo.takeSnapshot(canvasId, 'import', userId);

    db.clearQueryLog();
    await repo.restoreSnapshot(snap!.id, userId);

    // 1 行増やして 6 行にすると 120 個になり、控えは取れるのに戻せなくなる
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
    expect((await repo.listChars(canvasId)).length).toBe(100);
  });

  it('復元は現在の注記を出所によらず全部捨てる (控えの fixed と二重にしない)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(2, (i) => `元${i}`), [], userId);
    const snap = await repo.takeSnapshot(canvasId, 'import', userId);

    await repo.addChar(canvasId, { b: [9, 9, 9, 9], text: '後から直した', provenance: 'fixed' }, userId);
    await repo.restoreSnapshot(snap!.id, userId);

    const texts = (await repo.listChars(canvasId)).map((c) => c.text);
    expect(texts).toEqual(['元0', '元1']);
  });

  it('新しい順に並べて引ける — 同じ時刻に取れた 2 枚でも順序が決まる', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(1), [], userId);
    const a = await repo.takeSnapshot(canvasId, 'import', userId);
    const b = await repo.takeSnapshot(canvasId, 'infer', userId);

    // **時刻を明示的に揃えてから見る。** 「連続して取れば同じミリ秒になるはず」に
    // 頼ると、実行が遅い時だけ落ちるテストになる (実際 1 度落ちた)。
    // 見たいのは「created_at が同値の時に rowid で決着が付くこと」なので、
    // 同値の状況を作ってから確かめる。
    await db
      .prepare('UPDATE canvas_snapshots SET created_at = ? WHERE canvas_id = ?')
      .bind('2026-01-01T00:00:00.000Z', canvasId)
      .run();

    // ORDER BY created_at だけだと順序が不定になり、**「直前の控え」が別の時点を
    // 指す**ことがある。復元はまさにその 1 枚を選ぶ操作なので、ここは厳密に見る。
    const list = await repo.listSnapshots(canvasId, 10);
    expect(list.map((s) => s.id)).toEqual([b!.id, a!.id]);
    expect(list[0].kind).toBe('infer');
  });
});

describe('1 字ごとの項目 (attrs)', () => {
  it('控え → 復元で attrs が残る', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(2), [], userId);
    const [c0] = await repo.listChars(canvasId);
    await repo.updateCharAttrs(canvasId, [c0.id], { 語彙: '御下文' }, [], userId);
    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.updateCharAttrs(canvasId, [c0.id], { 語彙: null }, [], userId);
    await repo.restoreSnapshot(snap!.id, userId);
    const chars = await repo.listChars(canvasId);
    expect(chars.map((c) => c.attrs)).toEqual([{ 語彙: '御下文' }, null]);
  });
});

describe('復元と承認', () => {
  it('承認済みのコマを戻すと承認が外れる (中身が入れ替わるため)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(2), [], userId);
    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.setCanvasReview(canvasId, 'approved', userId, userId);

    await repo.restoreSnapshot(snap!.id, userId);

    const after = await repo.findCanvas(canvasId);
    // 承認を残すと「承認済みなのに中身は別物」が作れてしまう
    expect(after?.status).toBe('in_progress');
    expect(after?.reviewedBy).toBeNull();
  });
});

describe('機械の元の値 (auto_*) を落とさない', () => {
  /**
   * 再学習で効くのは「モデルの出力 → 人の最終値」の対で、それを持っているのが
   * `chars.auto_text` / `kaos.auto_person` と `auto_x1..y2`。
   * 控えがこれを運ばないと、**取り消しという安全機能が教師データを不可逆に消す**。
   */
  it('控え → 再推論 → 復元 で、人が直した文字のモデル側の値が残る', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(2, () => '侯'), [], userId);
    const [c0] = await repo.listChars(canvasId);

    // 人が読みと矩形を直す = ここで対ができる (auto_text は '侯' のまま、
    // auto_x1..y2 に動かす前の位置が入る)
    await repo.updateChar(c0.id, { text: '候', b: [11, 12, 13, 14] }, userId);
    const beforeSnap = (await repo.listChars(canvasId)).find((c) => c.text === '候')!;
    expect(beforeSnap.autoText).toBe('侯');
    expect(beforeSnap.autoB).toEqual([100, 100, 160, 160]);

    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.replaceMachineChars(
      canvasId,
      makeChars(1, () => '別'),
      { detector: 'd', recognizer: null, method: 'm' },
      userId,
    );
    await repo.restoreSnapshot(snap!.id, userId);

    const after = (await repo.listChars(canvasId)).find((c) => c.text === '候');
    expect(after).toBeDefined();
    expect(after!.autoText).toBe('侯');
    expect(after!.autoB).toEqual([100, 100, 160, 160]);
  });

  it('花押も同じ (auto_person と動かす前の矩形が残る)', async () => {
    await repo.bulkInsertAnnotations(canvasId, [], [{ b: [10, 20, 30, 40], person: '某貞' }], userId);
    const [k0] = await repo.listKaos(canvasId);
    await repo.updateKao(k0.id, { person: '某貞某', b: [15, 25, 35, 45] }, userId);

    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.restoreSnapshot(snap!.id, userId);

    const after = (await repo.listKaos(canvasId))[0];
    expect(after.person).toBe('某貞某');
    expect(after.autoPerson).toBe('某貞');
    expect(after.autoB).toEqual([10, 20, 30, 40]);
  });

  it('人が手で足した注記は復元しても auto_* が null のまま (嘘の対を作らない)', async () => {
    // 機械の出力が無い行に「人が置いた最初の位置」を機械の値として入れると、
    // 存在しない誤検出を学習させることになる。
    await repo.addChar(canvasId, { b: [1, 2, 3, 4], text: '手', provenance: 'fixed' }, userId);
    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.restoreSnapshot(snap!.id, userId);

    const after = (await repo.listChars(canvasId))[0];
    expect(after.text).toBe('手');
    expect(after.autoText).toBeNull();
    expect(after.autoB).toBeNull();
  });
});

describe('空のコマ', () => {
  // CLI の一括取り込みは新しいコマに入れる。ここで控えが無いと、取り込みを間違えても戻せない
  it('空のコマも控え、戻すと取り込みが取り消される', async () => {
    const snap = await repo.takeSnapshot(canvasId, 'import', userId);
    expect(snap).toMatchObject({ canvasId, kind: 'import', nChars: 0, nKaos: 0 });

    await repo.bulkInsertAnnotations(canvasId, makeChars(3), [{ b: [1, 2, 3, 4], person: '義満' }], userId);
    expect(await repo.restoreSnapshot(snap!.id, userId)).toEqual({ chars: 0, kaos: 0 });

    expect(await repo.listChars(canvasId)).toEqual([]);
    expect(await repo.listKaos(canvasId)).toEqual([]);
    expect(await repo.findCanvas(canvasId)).toMatchObject({ nChars: 0, nKaos: 0 });
  });
});

describe('控えを取らない場合', () => {
  it('無いコマは控えない', async () => {
    expect(await repo.takeSnapshot('no-such-canvas', 'infer', userId)).toBeNull();
  });

  it('戻せない量なら最初から控えない (部分的な控えは無い方が安全)', async () => {
    // MAX_ROWS = 3000。超えた分を控えると、復元が Worker のクエリ数上限に当たる
    await repo.bulkInsertAnnotations(canvasId, makeChars(3001), [], userId);
    expect(await repo.takeSnapshot(canvasId, 'infer', userId)).toBeNull();
  });

  it('無い控えは復元できない', async () => {
    expect(await repo.restoreSnapshot('no-such-snapshot', userId)).toBeNull();
  });
});

describe('控えの掃除', () => {
  it('1 コマにつき新しい 5 枚だけ残る (溜まりっぱなしにしない)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(1), [], userId);

    const made: string[] = [];
    for (let i = 0; i < 8; i++) {
      const s = await repo.takeSnapshot(canvasId, 'infer', userId);
      made.push(s!.id);
    }

    const kept = await repo.listSnapshots(canvasId, 50);
    expect(kept.length).toBe(5);
    // 残るのは新しい方 5 枚。listSnapshots と同じ基準 (created_at, rowid) で並ぶので、
    // 同じミリ秒に作られても「最後に作った 5 枚」で決まる。
    expect(kept.map((s) => s.id)).toEqual(made.slice(-5).reverse());
  });

  it('刈られるのは同じコマの分だけ (他のコマの戻り先を消さない)', async () => {
    // tag を変える。コマ ID は画像 URL から決定的に導かれるので、
    // 既定のままだと 2 つめのプロジェクトが同じコマを指してしまう。
    const other = await seedProject(repo, 'b');
    await repo.bulkInsertAnnotations(canvasId, makeChars(1), [], userId);
    await repo.bulkInsertAnnotations(other.canvasId, makeChars(1), [], other.owner.id);

    const keep = await repo.takeSnapshot(other.canvasId, 'infer', other.owner.id);
    for (let i = 0; i < 8; i++) await repo.takeSnapshot(canvasId, 'infer', userId);

    // 別のコマの 1 枚きりの控えは、こちらを何回取っても消えない
    const otherKept = await repo.listSnapshots(other.canvasId, 50);
    expect(otherKept.map((s) => s.id)).toEqual([keep!.id]);
  });

  it('刈られた控えは復元できない (消えたものは消えている)', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(1), [], userId);
    const oldest = await repo.takeSnapshot(canvasId, 'infer', userId);
    for (let i = 0; i < 5; i++) await repo.takeSnapshot(canvasId, 'infer', userId);

    expect(await repo.restoreSnapshot(oldest!.id, userId)).toBeNull();
  });
});
