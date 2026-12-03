/**
 * 領域ごとの項目 (kaos.attrs, migration 0026) の保存。chars.attrs (charAttrs.test.ts) と同じ要点:
 * 値が変わらない領域には書かない、provenance を動かさない、別のコマの領域が混ざったら何も書かない。
 * あわせて、控え (スナップショット) の復元で項目の値が落ちないこと。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { parseFields } from '@/domain/fields';
import { createTestRepo, seedProject } from '../testing/harness';
import type { Repository } from '../types';

const defs = parseFields({
  region: [
    { label: '種別', type: 'text', default: '花押' },
    { label: '備考', type: 'text' },
  ],
}).region;

let repo: Repository;
let canvasId: string;
let userId: string;
let ids: string[];

beforeEach(async () => {
  repo = createTestRepo().repo;
  const s = await seedProject(repo);
  canvasId = s.canvasId;
  userId = s.owner.id;
  await repo.bulkInsertAnnotations(
    canvasId,
    [],
    [0, 1, 2].map((i) => ({ b: [0, i * 10, 9, i * 10 + 9] as [number, number, number, number], person: '義満', provenance: 'auto' as const })),
    userId,
  );
  ids = (await repo.listKaos(canvasId)).map((k) => k.id);
});

describe('updateKaoAttrs', () => {
  it('値を入れ、provenance と人物名は動かさない', async () => {
    const r = await repo.updateKaoAttrs(canvasId, ids.slice(0, 2), { 備考: '左端' }, defs, userId);
    expect(r!.changed).toHaveLength(2);
    const kaos = await repo.listKaos(canvasId);
    expect(kaos.filter((k) => k.attrs?.備考 === '左端')).toHaveLength(2);
    expect(kaos.every((k) => k.provenance === 'auto' && k.person === '義満')).toBe(true);
    expect(kaos.find((k) => !k.attrs?.備考)!.attrs).toBeNull();
  });

  it('変わらない領域には書かない（既定値・空・同じ値）', async () => {
    await repo.updateKaoAttrs(canvasId, [ids[0]], { 備考: 'a' }, defs, userId);
    const r = await repo.updateKaoAttrs(canvasId, ids, { 種別: '花押', 備考: null }, defs, userId);
    expect(r!.changed.map((c) => c.after.id)).toEqual([ids[0]]);
    const none = await repo.updateKaoAttrs(canvasId, ids, { 種別: '花押' }, defs, userId);
    expect(none!.changed).toEqual([]);
  });

  it('別のコマの領域が混ざったら何も書かない', async () => {
    const r = await repo.updateKaoAttrs(canvasId, [ids[0], 'no-such'], { 備考: 'x' }, defs, userId);
    expect(r).toBeNull();
    expect((await repo.listKaos(canvasId)).every((k) => k.attrs === null)).toBe(true);
  });

  it('コマの revision が進み、承認は外れない', async () => {
    const before = (await repo.findCanvas(canvasId))!;
    await repo.updateKaoAttrs(canvasId, [ids[0]], { 備考: 'x' }, defs, userId);
    const after = (await repo.findCanvas(canvasId))!;
    expect(after.revision).toBe(before.revision + 1);
    expect(after.status).toBe(before.status);
  });
});

describe('addKao / 一括投入 / 控え', () => {
  it('addKao の attrs が入る（取り消しが消した領域を戻す経路）', async () => {
    const k = await repo.addKao(canvasId, { b: [1, 2, 30, 40], person: 'x', attrs: { 備考: '戻した' } }, userId);
    expect(k.attrs).toEqual({ 備考: '戻した' });
  });

  it('一括投入で attrs を持ち込める', async () => {
    await repo.bulkInsertAnnotations(canvasId, [], [{ b: [0, 0, 5, 5], person: 'y', provenance: 'imported', attrs: { 備考: '取込' } }], userId);
    expect((await repo.listKaos(canvasId)).some((k) => k.attrs?.備考 === '取込')).toBe(true);
  });

  it('控えを取って復元しても、領域の項目の値が残る', async () => {
    await repo.updateKaoAttrs(canvasId, [ids[0]], { 備考: '残る' }, defs, userId);
    const snap = await repo.takeSnapshot(canvasId, 'infer', userId);
    await repo.updateKaoAttrs(canvasId, [ids[0]], { 備考: null }, defs, userId);
    await repo.restoreSnapshot(snap!.id, userId);
    const kaos = await repo.listKaos(canvasId);
    expect(kaos.filter((k) => k.attrs?.備考 === '残る')).toHaveLength(1);
  });
});
