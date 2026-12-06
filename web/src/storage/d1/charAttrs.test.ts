/**
 * 1 字ごとの項目 (chars.attrs, migration 0021) の保存。
 *
 * 要点は 3 つ: 値が変わらない字には書かない、provenance を動かさない、
 * 別のコマの字が混ざったら何も書かない。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { parseFields } from '@/domain/fields';
import { createTestRepo, seedProject, seedUser } from '../testing/harness';
import type { Repository } from '../types';

const defs = parseFields({
  char: [
    { label: '区分', type: 'text', default: '単漢字' },
    { label: '語彙', type: 'text' },
    { label: '代表フラグ', type: 'flag' },
  ],
}).char;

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
    [0, 1, 2].map((i) => ({ b: [0, i * 10, 9, i * 10 + 9] as [number, number, number, number], text: '文', provenance: 'auto' as const })),
    [],
    userId,
  );
  ids = (await repo.listChars(canvasId)).map((c) => c.id);
});

describe('updateCharAttrs', () => {
  it('値を入れ、provenance は動かさない', async () => {
    const r = await repo.updateCharAttrs(canvasId, ids.slice(0, 2), { 語彙: '御下文' }, defs, userId);
    expect(r!.changed).toHaveLength(2);
    const chars = await repo.listChars(canvasId);
    expect(chars.filter((c) => c.attrs?.語彙 === '御下文')).toHaveLength(2);
    expect(chars.every((c) => c.provenance === 'auto')).toBe(true);
    expect(chars[2].attrs).toBeNull();
  });

  it('updated_by / updated_at は動かさない (確かめた人と日を、項目を書いた人に付け替えない)', async () => {
    const checker = await repo.updateChar(ids[0], { provenance: 'fixed' }, userId);
    const writer = (await seedUser(repo, 'writer', '項目を書く人')).id;
    const r = await repo.updateCharAttrs(canvasId, [ids[0]], { 語彙: '御下文' }, defs, writer);
    expect(r!.changed[0].after).toMatchObject({ updatedBy: userId, updatedAt: checker!.updatedAt });
    const after = (await repo.listChars(canvasId))[0];
    expect(after.attrs).toEqual({ 語彙: '御下文' });
    expect(after).toMatchObject({ provenance: 'fixed', updatedBy: userId, updatedAt: checker!.updatedAt });
  });

  it('変わらない字には書かない (既定値・空・同じ値)', async () => {
    await repo.updateCharAttrs(canvasId, [ids[0]], { 語彙: 'a' }, defs, userId);
    const before = (await repo.listChars(canvasId))[0];
    const r = await repo.updateCharAttrs(canvasId, ids, { 区分: '単漢字', 語彙: null, 備考: '' }, defs, userId);
    // 語彙が消えるのは ids[0] だけ
    expect(r!.changed.map((c) => c.after.id)).toEqual([ids[0]]);
    const none = await repo.updateCharAttrs(canvasId, ids, { 区分: '単漢字' }, defs, userId);
    expect(none!.changed).toEqual([]);
    expect(before.attrs).toEqual({ 語彙: 'a' });
  });

  it('コマの revision は進むが、承認は外さない', async () => {
    await repo.setCanvasReview(canvasId, 'approved', userId, userId);
    const rev = (await repo.findCanvas(canvasId))!.revision;
    await repo.updateCharAttrs(canvasId, [ids[0]], { 代表フラグ: '1' }, defs, userId);
    const c = (await repo.findCanvas(canvasId))!;
    expect(c.revision).toBe(rev + 1);
    expect(c.status).toBe('approved');
    // 変わらなければ進めない
    await repo.updateCharAttrs(canvasId, [ids[0]], { 代表フラグ: '1' }, defs, userId);
    expect((await repo.findCanvas(canvasId))!.revision).toBe(rev + 1);
  });

  it('別のコマの字や存在しない ID が混ざったら null で、何も書かない', async () => {
    const other = await seedProject(repo, 'b');
    await repo.bulkInsertAnnotations(other.canvasId, [{ b: [0, 0, 9, 9], text: '他' }], [], other.owner.id);
    const foreign = (await repo.listChars(other.canvasId))[0].id;
    expect(await repo.updateCharAttrs(canvasId, [ids[0], foreign], { 語彙: 'x' }, defs, userId)).toBeNull();
    expect(await repo.updateCharAttrs(canvasId, [ids[0], 'nope'], { 語彙: 'x' }, defs, userId)).toBeNull();
    expect((await repo.findChar(ids[0]))!.attrs).toBeNull();
  });

  it('addChar で attrs を戻せる / 壊れた JSON は null', async () => {
    const c = await repo.addChar(canvasId, { b: [1, 1, 5, 5], text: '字', attrs: { 語彙: 'v', 区分: ' ' } }, userId);
    expect(c.attrs).toEqual({ 語彙: 'v' });
  });
});
