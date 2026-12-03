/**
 * 注記スライスのテスト。**このファイルがこの harness の本命**。
 *
 * ここで押さえたいのは 2 つ:
 *   1. 一括投入が D1 のバインド変数上限 (1 クエリ 100 個) に当たらないこと。
 *      40 行 × 14 列 = 560 個を送っていた頃は、8 文字以上あるコマが必ず落ちていた。
 *      型検査も素の SQLite も素通りする類の不具合なので、ここで止める。
 *   2. 再投入で **fixed / rejected の注記が消えないこと**。
 *      消えると人が付けた校訂結果と、再学習用のハードネガティブが失われる。
 *      失った後では気付けないので、退行を検知できる形にしておく。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { charExportRow, isCorrected, isKaoCorrected, isMoved, kaoExportRow } from '@/domain/origin';

import type { InferenceMeta, Repository } from '../types';
import { INSERT_CHUNK } from './shared';
import type { FakeD1Database } from '../testing/d1-fake';
import { D1_MAX_BOUND_PARAMS } from '../testing/d1-fake';
import { createTestRepo, makeChars, seedProject } from '../testing/harness';

const META: InferenceMeta = { detector: 'yolo11x', recognizer: 'parseq', method: 'baseline' };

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

describe('一括投入とバインド変数の上限', () => {
  it('500 文字を一度に入れられる (行数に比例して変数が増えない)', async () => {
    db.clearQueryLog();
    const r = await repo.bulkInsertAnnotations(canvasId, makeChars(500), [], userId);

    expect(r.chars).toBe(500);
    expect((await repo.listChars(canvasId)).length).toBe(500);
    // 1 文あたりの変数は行数によらず数個。ここが 100 を超えたら D1 で落ちる
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('文字と花押を混ぜて 500 + 500 でも入る', async () => {
    const kaos = makeChars(500).map((c) => ({ b: c.b, person: '花押', detScore: 0.8 }));
    db.clearQueryLog();
    const r = await repo.bulkInsertAnnotations(canvasId, makeChars(500), kaos, userId);

    expect(r).toMatchObject({ chars: 500, kaos: 500, kept: 0 });
    expect((await repo.listKaos(canvasId)).length).toBe(500);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('1 コマ 2 万字でも入る (INSERT_CHUNK が JSON の大きさを抑えている)', async () => {
    // 刻まずに 1 文へ詰めると、JSON が D1 の 1 値 2 MB を超えて落ちる。
    // INSERT_CHUNK を大きくした時にここが赤くなるのが狙い。
    const n = INSERT_CHUNK * 40;
    db.clearQueryLog();
    await repo.bulkInsertAnnotations(canvasId, makeChars(n), [], userId);

    expect((await repo.findCanvas(canvasId))?.nChars).toBe(n);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('コマの文字数・花押数はテーブルを数え直して入る', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(7), [{ b: [1, 2, 3, 4] }], userId);
    const canvas = await repo.findCanvas(canvasId);
    expect(canvas).toMatchObject({ nChars: 7, nKaos: 1 });
    expect(canvas!.revision).toBeGreaterThan(0);
  });
});

describe('再投入で人手の判定を残す', () => {
  /** auto の文字を入れ、1 つを fixed に、1 つを rejected にした状態を作る。 */
  async function withHumanVerified() {
    await repo.bulkInsertAnnotations(canvasId, makeChars(5, (i) => `字${i}`), [], userId);
    const chars = await repo.listChars(canvasId);
    await repo.updateChar(chars[0].id, { text: '直', provenance: 'fixed' }, userId);
    await repo.updateChar(chars[1].id, { provenance: 'rejected' }, userId);
    return chars;
  }

  it('再推論しても fixed / rejected は消えない', async () => {
    await withHumanVerified();

    const r = await repo.replaceMachineChars(canvasId, makeChars(3, () => '新'), META, userId);
    expect(r).toMatchObject({ inserted: 3, kept: 2 });

    const after = await repo.listChars(canvasId);
    expect(after.length).toBe(5); // 人手 2 + 新しい 3
    expect(after.filter((c) => c.provenance === 'fixed').map((c) => c.text)).toEqual(['直']);
    expect(after.filter((c) => c.provenance === 'rejected').length).toBe(1);
    // 未検証 (auto) は入れ替わっている
    expect(after.filter((c) => c.provenance === 'auto').map((c) => c.text)).toEqual([
      '新',
      '新',
      '新',
    ]);
  });

  it('一括投入でも fixed / rejected は消えない (chars と kaos の合算で数える)', async () => {
    await withHumanVerified();
    await repo.addKao(canvasId, { b: [10, 10, 40, 40], person: '', provenance: 'rejected', note: '草名' }, userId);

    const r = await repo.bulkInsertAnnotations(canvasId, makeChars(2), [{ b: [1, 2, 3, 4] }], userId);
    expect(r.kept).toBe(3); // chars 2 + kaos 1

    const kaos = await repo.listKaos(canvasId);
    expect(kaos.filter((k) => k.provenance === 'rejected').map((k) => k.note)).toEqual(['草名']);
  });

  it('花押の再検出で rejected (草名・影字) を消さない — 再学習のハードネガティブだから', async () => {
    await repo.addKao(canvasId, { b: [10, 10, 40, 40], provenance: 'rejected', note: '影字' }, userId);
    await repo.addKao(canvasId, { b: [50, 50, 90, 90], person: '義満', provenance: 'fixed' }, userId);
    await repo.addKao(canvasId, { b: [70, 70, 99, 99], provenance: 'auto' }, userId);

    const r = await repo.replaceMachineKaos(canvasId, [{ b: [1, 1, 20, 20] }], userId);
    expect(r).toMatchObject({ inserted: 1, kept: 2 });

    const kaos = await repo.listKaos(canvasId);
    expect(kaos.length).toBe(3);
    expect(kaos.some((k) => k.note === '影字')).toBe(true);
    expect(kaos.some((k) => k.person === '義満')).toBe(true);
  });

  it('re-inference keeps inference meta and leaves an untouched page untouched', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(2), META, userId);
    expect(await repo.findCanvas(canvasId)).toMatchObject({
      detector: 'yolo11x',
      recognizer: 'parseq',
      inferMethod: 'baseline',
      // A machine write is not "a person started work" (2026-11-16: after a bulk
      // run every page showed 作業中).
      status: 'untouched',
      nChars: 2,
    });

    // 承認済みでも再推論は「中身が変わる」ので承認が外れる (docs/TODO.md「承認後の編集」)。
    // 承認を残すと「いつの中身に対する承認か」が分からなくなる。
    await repo.setCanvasReview(canvasId, 'approved', userId, userId);
    await repo.replaceMachineChars(canvasId, makeChars(2), META, userId);
    const after = await repo.findCanvas(canvasId);
    expect(after?.status).toBe('in_progress');
    // 承認印も一緒に落ちる (誰も見ていない中身に承認者名が残らない)
    expect(after?.reviewedBy).toBeNull();
  });

  it('no machine write path moves an untouched page to in_progress', async () => {
    await repo.bulkInsertAnnotations(canvasId, makeChars(3), [{ b: [1, 1, 20, 20] }], userId);
    expect((await repo.findCanvas(canvasId))?.status).toBe('untouched');

    await repo.replaceMachineKaos(canvasId, [{ b: [2, 2, 30, 30] }], userId);
    expect((await repo.findCanvas(canvasId))?.status).toBe('untouched');

    await repo.clearMachineChars(canvasId, userId);
    expect((await repo.findCanvas(canvasId))?.status).toBe('untouched');
  });

  it('a human edit after a machine write starts work', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(2), META, userId);
    await repo.addChar(canvasId, { b: [10, 20, 30, 40], text: '一' }, userId);
    expect((await repo.findCanvas(canvasId))?.status).toBe('in_progress');
  });
});

describe('1 文字ずつの編集', () => {
  it('足す・直す・消すでコマの集計と版が動く', async () => {
    const added = await repo.addChar(canvasId, { b: [10, 20, 30, 40], text: '一' }, userId);
    expect(added).toMatchObject({ text: '一', provenance: 'fixed', b: [10, 20, 30, 40] });
    expect((await repo.findCanvas(canvasId))?.nChars).toBe(1);

    const updated = await repo.updateChar(added.id, { text: '二' }, userId);
    expect(updated?.text).toBe('二');
    expect(await repo.findChar(added.id)).toMatchObject({ text: '二' });

    const deleted = await repo.deleteChar(added.id);
    expect(deleted?.text).toBe('二');
    expect(await repo.findChar(added.id)).toBeNull();
    expect((await repo.findCanvas(canvasId))?.nChars).toBe(0);
  });

  it('矩形を動かしたら認識スコアは捨てる (別の字を指しているかもしれないため)', async () => {
    await repo.bulkInsertAnnotations(canvasId, [{ b: [0, 0, 10, 10], text: '一', recScore: 0.99 }], [], userId);
    const [c] = await repo.listChars(canvasId);
    expect(c.recScore).toBe(0.99);

    const moved = await repo.updateChar(c.id, { b: [5, 5, 20, 20] }, userId);
    expect(moved?.recScore).toBeNull();
    expect(moved?.b).toEqual([5, 5, 20, 20]);
  });

  it('座標は整数に丸め、スコアは小数第 3 位まで', async () => {
    const c = await repo.addChar(canvasId, { b: [1.4, 2.5, 3.6, 4.5], detScore: 0.123456 }, userId);
    expect(c.b).toEqual([1, 3, 4, 5]);
    expect(c.detScore).toBe(0.123);
  });

  it('無い注記を直す・消すと null が返る', async () => {
    expect(await repo.updateChar('no-such-id', { text: 'x' }, userId)).toBeNull();
    expect(await repo.deleteChar('no-such-id')).toBeNull();
    expect(await repo.updateKao('no-such-id', { person: 'x' }, userId)).toBeNull();
    expect(await repo.deleteKao('no-such-id')).toBeNull();
  });

  it('花押は人物・典拠 ID・却下理由を持てる', async () => {
    const k = await repo.addKao(canvasId, { b: [1, 2, 3, 4], person: '義満' }, userId);
    const updated = await repo.updateKao(
      k.id,
      { person: '', personId: null, provenance: 'rejected', note: '草名' },
      userId,
    );
    expect(updated).toMatchObject({ person: '', provenance: 'rejected', note: '草名' });
    expect(await repo.findKao(k.id)).toMatchObject({ note: '草名' });
  });

  it('文字は読み順で返る', async () => {
    await repo.bulkInsertAnnotations(
      canvasId,
      [
        { b: [0, 0, 1, 1], text: '三', readingOrder: 2 },
        { b: [0, 0, 1, 1], text: '一', readingOrder: 0 },
        { b: [0, 0, 1, 1], text: '二', readingOrder: 1 },
      ],
      [],
      userId,
    );
    expect((await repo.listChars(canvasId)).map((c) => c.text)).toEqual(['一', '二', '三']);
  });

  it('無いコマに注記を入れようとしたら落ちる (取り違えを黙って通さない)', async () => {
    await expect(repo.addChar('no-such-canvas', { b: [1, 2, 3, 4] }, userId)).rejects.toThrow(
      /canvas not found/,
    );
  });
});

/**
 * **モデルが何と読んだかを chars に残す** (migration 0006)。
 *
 * 人が直すと text が上書きされるので、以前はモデルの出力が activity の before_json に
 * しか残っていなかった。activity には刈り込みの仕組みが無く無制限に増えるテーブルなので、
 * 「重いから古い履歴を消そう」となった瞬間に**再学習でいちばん効く「誤り → 正解」の対**が
 * 消える形だった。失った後では気付けないので、退行をここで止める。
 */
describe('モデルの元の値を chars に残す', () => {
  it('推論で入れた文字はモデルの読みを持つ', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(2, () => '侯'), META, userId);
    const chars = await repo.listChars(canvasId);
    expect(chars.map((c) => c.autoText)).toEqual(['侯', '侯']);
    // 動かされていないので矩形は現在値がそのまま機械の値。二重には持たない
    expect(chars.map((c) => c.autoB)).toEqual([null, null]);
  });

  it('人が手で足した文字にはモデルの読みが無い (空文字ではなく null)', async () => {
    // '' にすると「モデルが読みを出さなかった」と区別がつかなくなる
    const c = await repo.addChar(canvasId, { b: [1, 2, 3, 4], text: '一' }, userId);
    expect(c.autoText).toBeNull();
    expect(c.autoB).toBeNull();
  });

  it('検出だけで読みが空でも、機械由来なら空文字として残る', async () => {
    await repo.bulkInsertAnnotations(canvasId, [{ b: [0, 0, 9, 9] }], [], userId);
    const [c] = await repo.listChars(canvasId);
    expect(c.autoText).toBe('');
  });

  it('人が読みを直してもモデルの読みは残る (これがいちばん効く対)', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(1, () => '侯'), META, userId);
    const [c] = await repo.listChars(canvasId);

    const fixed = await repo.updateChar(c.id, { text: '候', provenance: 'fixed' }, userId);
    expect(fixed).toMatchObject({ text: '候', autoText: '侯', provenance: 'fixed' });
    expect(await repo.findChar(c.id)).toMatchObject({ text: '候', autoText: '侯' });
  });

  it('二度直してもモデルの読みは最初のまま (人の値で上書きされない)', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(1, () => '侯'), META, userId);
    const [c] = await repo.listChars(canvasId);

    await repo.updateChar(c.id, { text: '候' }, userId);
    await repo.updateChar(c.id, { text: '倏' }, userId);
    await repo.updateChar(c.id, { text: '候' }, userId);
    expect(await repo.findChar(c.id)).toMatchObject({ text: '候', autoText: '侯' });
  });

  it('矩形を動かすと動かす前の位置が残り、二度目の移動では書き換わらない', async () => {
    await repo.bulkInsertAnnotations(canvasId, [{ b: [10, 20, 30, 40], text: '一' }], [], userId);
    const [c] = await repo.listChars(canvasId);
    expect(c.autoB).toBeNull();

    const moved = await repo.updateChar(c.id, { b: [11, 21, 33, 44] }, userId);
    expect(moved?.autoB).toEqual([10, 20, 30, 40]);

    // 二度目以降はモデルの位置を保つ。ここが上書きされると対が崩れる
    const again = await repo.updateChar(c.id, { b: [50, 60, 70, 80] }, userId);
    expect(again).toMatchObject({ b: [50, 60, 70, 80], autoB: [10, 20, 30, 40], autoText: '一' });
  });

  it('人が足した文字を動かしてもモデルの矩形は作らない (機械の出力が無いのだから)', async () => {
    const c = await repo.addChar(canvasId, { b: [1, 2, 3, 4], text: '一' }, userId);
    const moved = await repo.updateChar(c.id, { b: [5, 6, 7, 8] }, userId);
    expect(moved).toMatchObject({ autoText: null, autoB: null });
  });

  it('再推論で残る fixed の行は、直す前のモデルの読みを保ったまま', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(2, () => '侯'), META, userId);
    const [c] = await repo.listChars(canvasId);
    await repo.updateChar(c.id, { text: '候', provenance: 'fixed' }, userId);

    await repo.replaceMachineChars(canvasId, makeChars(1, () => '新'), META, userId);
    const after = await repo.listChars(canvasId);
    expect(after.find((x) => x.id === c.id)).toMatchObject({ text: '候', autoText: '侯' });
  });

  it('書き出した対をそのまま入れ直せる (autoText を明示した投入)', async () => {
    await repo.bulkInsertAnnotations(
      canvasId,
      [{ b: [0, 0, 9, 9], text: '候', provenance: 'fixed', autoText: '侯' }],
      [],
      userId,
    );
    const [c] = await repo.listChars(canvasId);
    expect(c).toMatchObject({ text: '候', autoText: '侯', provenance: 'fixed' });
  });

  it('書き出しに対が出る (誤りは at ≠ t、動かした矩形は ab)', async () => {
    await repo.replaceMachineChars(canvasId, makeChars(3, () => '侯'), META, userId);
    const chars = await repo.listChars(canvasId);
    // 読みを直した / 矩形を動かした / 人が手で足した の 3 通りを並べる
    await repo.updateChar(chars[0].id, { text: '候', provenance: 'fixed' }, userId);
    await repo.updateChar(chars[1].id, { b: [1, 2, 3, 4], provenance: 'fixed' }, userId);
    await repo.addChar(canvasId, { b: [9, 9, 19, 19], text: '人' }, userId);

    // export ルートが返す形 (domain/origin.ts)
    const rows = (await repo.listChars(canvasId)).map(charExportRow);

    const corrected = rows.find((r) => r.t === '候')!;
    expect(corrected).toMatchObject({ at: '侯', t: '候' });
    expect(isCorrected(corrected)).toBe(true);
    expect(corrected.ab).toBeUndefined();

    const moved = rows.find((r) => r.b[0] === 1)!;
    expect(moved).toMatchObject({ at: '侯', t: '侯', ab: [100, 140, 160, 200] });
    expect(isMoved(moved)).toBe(true);
    expect(isCorrected(moved)).toBe(false);

    // 人が足した文字は対を持たないので at ごと出ない (2 万字分の null を載せないため)
    const handmade = rows.find((r) => r.t === '人')!;
    expect(handmade.at).toBeUndefined();
    expect(handmade.ab).toBeUndefined();
  });

  it('埋め戻し済みの未検証の行も、上限を超えずに一括で入る', async () => {
    // auto_text が 1 列増えた分で D1 の 100 個制限に触れていないことを見る
    db.clearQueryLog();
    await repo.bulkInsertAnnotations(canvasId, makeChars(500), [], userId);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
    expect((await repo.listChars(canvasId)).every((c) => c.autoText === '文')).toBe(true);
  });
});

/**
 * **モデル/インポート元が誰の花押だと言ったかを kaos に残す** (migration 0007)。
 *
 * chars の auto_text (migration 0006) とまったく同じ仕組み。人が person を直すと
 * 上書きされるので、以前は機械の出力が activity の before_json にしか残っていなかった。
 * activity は刈り込みの仕組みが無く無制限に増えるので、「重いから古い履歴を消そう」と
 * なった瞬間に対が消える形だった。
 *
 * 花押ではこれが特に効く。既知の系統的な誤検出 (草名 = 自筆の草書署名 / 影字 = 紙背からの
 * 裏写り) を rejected + 理由でハードネガティブとして残しているのと同じ発想で、
 * **人物名の訂正も「モデルの出力 → 人の最終値」の対として残す**。
 */
describe('モデルの元の値を kaos に残す', () => {
  /** 花押の入力を n 件。矩形は横に並べる (makeChars と違う位置にして取り違えを防ぐ)。 */
  const makeKaos = (n: number, person: (i: number) => string = () => '足利尊氏') =>
    Array.from({ length: n }, (_, i) => ({
      b: [500 + i * 40, 500, 560 + i * 40, 560] as [number, number, number, number],
      person: person(i),
      detScore: 0.8,
    }));

  it('推論・投入で入れた花押はモデルの人物名を持つ', async () => {
    await repo.replaceMachineKaos(canvasId, makeKaos(2), userId);
    const kaos = await repo.listKaos(canvasId);
    expect(kaos.map((k) => k.autoPerson)).toEqual(['足利尊氏', '足利尊氏']);
    // 動かされていないので矩形は現在値がそのまま機械の値。二重には持たない
    expect(kaos.map((k) => k.autoB)).toEqual([null, null]);
  });

  it('人が手で足した花押にはモデルの人物名が無い (空文字ではなく null)', async () => {
    // '' にすると「検出器が人物名を出さなかった」と区別がつかなくなる
    const k = await repo.addKao(canvasId, { b: [1, 2, 3, 4], person: '足利尊氏' }, userId);
    expect(k.autoPerson).toBeNull();
    expect(k.autoB).toBeNull();
  });

  it('検出だけで人物名が空でも、機械由来なら空文字として残る', async () => {
    // 検出器だけを回した時の普通の状態。null とは意味が違う
    await repo.bulkInsertAnnotations(canvasId, [], [{ b: [0, 0, 9, 9] }], userId);
    const [k] = await repo.listKaos(canvasId);
    expect(k.autoPerson).toBe('');
  });

  it('人が人物名を直してもモデルの人物名は残る (これがいちばん効く対)', async () => {
    await repo.replaceMachineKaos(canvasId, makeKaos(1), userId);
    const [k] = await repo.listKaos(canvasId);

    const fixed = await repo.updateKao(k.id, { person: '足利直義', provenance: 'fixed' }, userId);
    expect(fixed).toMatchObject({ person: '足利直義', autoPerson: '足利尊氏', provenance: 'fixed' });
    expect(await repo.findKao(k.id)).toMatchObject({ person: '足利直義', autoPerson: '足利尊氏' });
  });

  it('二度直してもモデルの人物名は最初のまま (人の値で上書きされない)', async () => {
    await repo.replaceMachineKaos(canvasId, makeKaos(1), userId);
    const [k] = await repo.listKaos(canvasId);

    await repo.updateKao(k.id, { person: '足利直義' }, userId);
    await repo.updateKao(k.id, { person: '足利義詮' }, userId);
    await repo.updateKao(k.id, { person: '足利直義' }, userId);
    expect(await repo.findKao(k.id)).toMatchObject({ person: '足利直義', autoPerson: '足利尊氏' });
  });

  it('却下 (草名・影字) してもモデルの値は残る', async () => {
    // **ここが花押のいちばんの勘所。** rejected はハードネガティブとして残す設計なので、
    // 「モデルが誰の花押だと言って、人が違うと判定したか」まで揃っていないと、
    // なぜ間違えたか (草名なのか影字なのか) を対として学習に渡せない。
    await repo.replaceMachineKaos(canvasId, makeKaos(2), userId);
    const kaos = await repo.listKaos(canvasId);

    const rejected = await repo.updateKao(
      kaos[0].id,
      { provenance: 'rejected', note: '草名' },
      userId,
    );
    expect(rejected).toMatchObject({ provenance: 'rejected', note: '草名', autoPerson: '足利尊氏' });

    // 却下と同時に矩形を詰め直した場合も、モデルの位置は残る
    const shifted = await repo.updateKao(
      kaos[1].id,
      { b: [1, 2, 3, 4], provenance: 'rejected', note: '影字' },
      userId,
    );
    expect(shifted).toMatchObject({
      provenance: 'rejected',
      note: '影字',
      autoPerson: '足利尊氏',
      autoB: [540, 500, 600, 560],
    });
  });

  it('却下した花押は再検出で消えず、モデルの値も保ったまま', async () => {
    // replaceMachineKaos は fixed / rejected を残す。その行の対も一緒に残ること
    await repo.replaceMachineKaos(canvasId, makeKaos(2), userId);
    const [k] = await repo.listKaos(canvasId);
    await repo.updateKao(k.id, { provenance: 'rejected', note: '影字' }, userId);

    await repo.replaceMachineKaos(canvasId, makeKaos(1, () => '新田義貞'), userId);
    const after = await repo.listKaos(canvasId);
    expect(after.find((x) => x.id === k.id)).toMatchObject({
      provenance: 'rejected',
      note: '影字',
      autoPerson: '足利尊氏',
    });
  });

  it('矩形を動かすと動かす前の位置が残り、二度目の移動では書き換わらない', async () => {
    await repo.bulkInsertAnnotations(canvasId, [], [{ b: [10, 20, 30, 40], person: '花押' }], userId);
    const [k] = await repo.listKaos(canvasId);
    expect(k.autoB).toBeNull();

    const moved = await repo.updateKao(k.id, { b: [11, 21, 33, 44] }, userId);
    expect(moved?.autoB).toEqual([10, 20, 30, 40]);

    // 二度目以降はモデルの位置を保つ。ここが上書きされると対が崩れる
    const again = await repo.updateKao(k.id, { b: [50, 60, 70, 80] }, userId);
    expect(again).toMatchObject({ b: [50, 60, 70, 80], autoB: [10, 20, 30, 40], autoPerson: '花押' });
  });

  it('人が足した花押を動かしてもモデルの矩形は作らない (機械の出力が無いのだから)', async () => {
    const k = await repo.addKao(canvasId, { b: [1, 2, 3, 4], person: '足利尊氏' }, userId);
    const moved = await repo.updateKao(k.id, { b: [5, 6, 7, 8] }, userId);
    expect(moved).toMatchObject({ autoPerson: null, autoB: null });
  });

  it('書き出した対をそのまま入れ直せる (autoPerson を明示した投入)', async () => {
    await repo.bulkInsertAnnotations(
      canvasId,
      [],
      [{ b: [0, 0, 9, 9], person: '足利直義', provenance: 'fixed', autoPerson: '足利尊氏' }],
      userId,
    );
    const [k] = await repo.listKaos(canvasId);
    expect(k).toMatchObject({ person: '足利直義', autoPerson: '足利尊氏', provenance: 'fixed' });
  });

  it('書き出しに対が出る (誤りは ap ≠ p、動かした矩形は ab、却下も落とさない)', async () => {
    await repo.replaceMachineKaos(canvasId, makeKaos(3), userId);
    const kaos = await repo.listKaos(canvasId);
    // 人物名を直した / 矩形を動かした / 却下した の 3 通り + 人が手で足した 1 件
    await repo.updateKao(kaos[0].id, { person: '足利直義', provenance: 'fixed' }, userId);
    await repo.updateKao(kaos[1].id, { b: [1, 2, 3, 4], provenance: 'fixed' }, userId);
    await repo.updateKao(kaos[2].id, { provenance: 'rejected', note: '草名' }, userId);
    await repo.addKao(canvasId, { b: [900, 900, 950, 950], person: '新田義貞' }, userId);

    // export ルートが返す形 (domain/origin.ts)
    const rows = (await repo.listKaos(canvasId)).map(kaoExportRow);

    const corrected = rows.find((r) => r.p === '足利直義')!;
    expect(corrected).toMatchObject({ ap: '足利尊氏', p: '足利直義' });
    expect(isKaoCorrected(corrected)).toBe(true);
    expect(corrected.ab).toBeUndefined();

    const moved = rows.find((r) => r.b[0] === 1)!;
    expect(moved).toMatchObject({ ap: '足利尊氏', p: '足利尊氏', ab: [540, 500, 600, 560] });
    expect(isMoved(moved)).toBe(true);
    expect(isKaoCorrected(moved)).toBe(false);

    // 却下でも対は落とさない。「モデルが何を花押と取り違えたか」が残る
    const rejected = rows.find((r) => r.st === 'rejected')!;
    expect(rejected).toMatchObject({ ap: '足利尊氏', nt: '草名' });

    // 人が足した花押は対を持たないので ap ごと出ない
    const handmade = rows.find((r) => r.p === '新田義貞')!;
    expect(handmade.ap).toBeUndefined();
    expect(handmade.ab).toBeUndefined();
  });

  it('auto_person が増えても、上限を超えずに一括で入る', async () => {
    // kaos も 1 列増えたので D1 の 100 個制限に触れていないことを見る
    db.clearQueryLog();
    await repo.bulkInsertAnnotations(canvasId, [], makeKaos(500), userId);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
    expect((await repo.listKaos(canvasId)).every((k) => k.autoPerson === '足利尊氏')).toBe(true);
  });
});
