import { describe, expect, it } from 'vitest';

import { packChar, packKao, unpackChar, unpackKao, type PackedChar, type PackedKao } from './snapshot';

/**
 * 位置固定の配列で詰めているので、**列がずれても型では気づけない**。
 * det_score の欄に reading_order が入った控えは、復元するまで分からない。
 * ここで往復を固定しておく。
 *
 * `auto_*` (モデルの元の値) は再学習で効く対そのものなので、
 * **落ちていないこと**も一緒に固定する。
 */

const charRow = {
  x1: 10,
  y1: 20,
  x2: 30,
  y2: 44,
  text: '花',
  reading_order: 7,
  provenance: 'fixed',
  det_score: 0.93,
  rec_score: 0.81,
  auto_text: '化',
  auto_x1: 11,
  auto_y1: 21,
  auto_x2: 31,
  auto_y2: 45,
};

const kaoRow = {
  x1: 100,
  y1: 200,
  x2: 160,
  y2: 300,
  person: '某貞某',
  person_id: 'p-1',
  provenance: 'rejected',
  note: '草名',
  det_score: 0.42,
  auto_person: '某貞',
  auto_x1: 101,
  auto_y1: 201,
  auto_x2: 161,
  auto_y2: 301,
};

describe('文字の詰め方', () => {
  it('往復しても値が入れ替わらない', () => {
    const back = unpackChar(packChar(charRow));
    expect(back).toEqual({
      x1: 10,
      y1: 20,
      x2: 30,
      y2: 44,
      text: '花',
      readingOrder: 7,
      provenance: 'fixed',
      detScore: 0.93,
      recScore: 0.81,
      autoText: '化',
      autoX1: 11,
      autoY1: 21,
      autoX2: 31,
      autoY2: 45,
      attrs: null,
    });
  });

  it('モデルの読み (auto_text) が人の読み (text) と入れ替わらない', () => {
    // ここが入れ替わると「誤り → 正解」の対が逆向きになり、
    // 再学習で正解を誤りとして教えることになる。値では気づけない壊れ方。
    const back = unpackChar(packChar(charRow));
    expect(back.text).toBe('花');
    expect(back.autoText).toBe('化');
  });

  it('モデルの矩形 (auto_*) が人の矩形と入れ替わらない', () => {
    const back = unpackChar(packChar(charRow));
    expect([back.x1, back.y1, back.x2, back.y2]).toEqual([10, 20, 30, 44]);
    expect([back.autoX1, back.autoY1, back.autoX2, back.autoY2]).toEqual([11, 21, 31, 45]);
  });

  it('機械の出力が無い行 (人が手で足した) は auto_* が全部 null', () => {
    const back = unpackChar(
      packChar({ ...charRow, auto_text: null, auto_x1: null, auto_y1: null, auto_x2: null, auto_y2: null }),
    );
    expect(back.autoText).toBeNull();
    expect([back.autoX1, back.autoY1, back.autoX2, back.autoY2]).toEqual([null, null, null, null]);
  });

  it('矩形が半端に欠けていたら 4 つとも null に倒す (3 点の矩形は復元できない)', () => {
    const back = unpackChar(packChar({ ...charRow, auto_y2: null }));
    expect([back.autoX1, back.autoY1, back.autoX2, back.autoY2]).toEqual([null, null, null, null]);
    // 読みの方は矩形と独立に残る (別々に確定するため)
    expect(back.autoText).toBe('化');
  });

  it('auto_* を足す前の控え (9 要素) も戻せる — 欠けていれば null', () => {
    // 版数は持たせず長さで見分ける。既存の控えを戻せなくしないための互換。
    const old = [10, 20, 30, 44, '花', 7, 'fixed', 0.93, 0.81] as unknown as PackedChar;
    const back = unpackChar(old);
    expect(back).toMatchObject({ text: '花', readingOrder: 7, detScore: 0.93 });
    expect(back.autoText).toBeNull();
    expect([back.autoX1, back.autoY1, back.autoX2, back.autoY2]).toEqual([null, null, null, null]);
  });

  it('紛れやすい 3 つ (reading_order / provenance / det_score) が混ざらない', () => {
    // 値をすべて別物にして、取り違えたら必ず落ちるようにする。
    const back = unpackChar(packChar({ ...charRow, reading_order: 1, det_score: 0.2, rec_score: 0.3 }));
    expect(back.readingOrder).toBe(1);
    expect(back.detScore).toBe(0.2);
    expect(back.recScore).toBe(0.3);
    expect(back.provenance).toBe('fixed');
  });

  it('rec_score は null を保つ (認識していない文字)', () => {
    expect(unpackChar(packChar({ ...charRow, rec_score: null })).recScore).toBeNull();
  });

  it('JSON を経由しても壊れない (控えは TEXT 列に入る)', () => {
    const packed = packChar(charRow);
    expect(unpackChar(JSON.parse(JSON.stringify(packed)))).toEqual(unpackChar(packed));
  });

  it('配列の長さは 15 (ここが変わったら復元の INSERT と ROWS_PER_STMT も直す)', () => {
    expect(packChar(charRow)).toHaveLength(15);
  });
});

describe('花押の詰め方', () => {
  it('往復しても値が入れ替わらない', () => {
    expect(unpackKao(packKao(kaoRow))).toEqual({
      x1: 100,
      y1: 200,
      x2: 160,
      y2: 300,
      person: '某貞某',
      personId: 'p-1',
      provenance: 'rejected',
      note: '草名',
      detScore: 0.42,
      autoPerson: '某貞',
      autoX1: 101,
      autoY1: 201,
      autoX2: 161,
      autoY2: 301,
      attrs: null,
    });
  });

  it('モデルの人物名 (auto_person) が人の確定値と入れ替わらない', () => {
    const back = unpackKao(packKao(kaoRow));
    expect(back.person).toBe('某貞某');
    expect(back.autoPerson).toBe('某貞');
  });

  it('auto_* を足す前の控え (9 要素) も戻せる', () => {
    const old = [100, 200, 160, 300, '某貞某', 'p-1', 'rejected', '草名', 0.42] as unknown as PackedKao;
    const back = unpackKao(old);
    expect(back).toMatchObject({ person: '某貞某', provenance: 'rejected', note: '草名' });
    expect(back.autoPerson).toBeNull();
    expect([back.autoX1, back.autoY1, back.autoX2, back.autoY2]).toEqual([null, null, null, null]);
  });

  it('却下理由 (note) が provenance と入れ替わらない', () => {
    // どちらも文字列なので、ずれても型では捕まらない組み合わせ。
    const back = unpackKao(packKao(kaoRow));
    expect(back.provenance).toBe('rejected');
    expect(back.note).toBe('草名');
  });

  it('person_id と note は null を保つ', () => {
    const back = unpackKao(packKao({ ...kaoRow, person_id: null, note: null }));
    expect(back.personId).toBeNull();
    expect(back.note).toBeNull();
  });

  it('配列の長さは 15（末尾が領域ごとの項目）', () => {
    expect(packKao(kaoRow)).toHaveLength(15);
  });

  it('領域ごとの項目 (attrs) が往復する。足す前の控えでは null', () => {
    const back = unpackKao(packKao({ ...kaoRow, attrs: '{"備考":"左"}' }));
    expect(back.attrs).toEqual({ 備考: '左' });
    const old = [100, 200, 160, 300, '某貞某', 'p-1', 'rejected', '草名', 0.42] as unknown as PackedKao;
    expect(unpackKao(old).attrs).toBeNull();
  });
});

describe('attrs (migration 0021)', () => {
  const row = { x1: 1, y1: 2, x2: 3, y2: 4, text: '字', reading_order: 0, provenance: 'fixed', det_score: 1, rec_score: null };
  it('詰めてほどくと残り、無い・古い控えは null', () => {
    const p = packChar({ ...row, attrs: '{"語彙":"御下文"}' });
    expect(unpackChar(p).attrs).toEqual({ 語彙: '御下文' });
    expect(unpackChar(packChar(row)).attrs).toBeNull();
    expect(unpackChar(p.slice(0, 14) as PackedChar).attrs).toBeNull();
  });
});
