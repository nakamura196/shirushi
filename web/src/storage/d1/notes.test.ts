/**
 * 自由注記 (notes, migration 0032) の保存。
 * 要点: 矩形・多角形の往復、外接矩形、変わらない更新は何も書かない、
 * 一括 INSERT が 100 変数の制限に触れない、取り込み単位の取り消し、コマ・史料・プロジェクトの削除で消える。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { NoteInput } from '@/domain/notes';
import { createTestRepo, seedCanvas, seedProject, canvasUrl } from '../testing/harness';
import type { Repository } from '../types';

let repo: Repository;
let canvasId: string;
let projectId: string;
let userId: string;
let sourceId: string;
let ownerRepo: ReturnType<typeof createTestRepo>;

beforeEach(async () => {
  ownerRepo = createTestRepo();
  repo = ownerRepo.repo;
  const s = await seedProject(repo);
  canvasId = s.canvasId;
  projectId = s.project.id;
  userId = s.owner.id;
  sourceId = s.source.id;
});

const rect = (y: number, extra: Partial<NoteInput> = {}): NoteInput => ({
  shape: 'rect',
  b: [10, y, 50, y + 20],
  ...extra,
});

describe('createNote / findNote / listNotes', () => {
  it('矩形を保存して読み戻せる', async () => {
    const n = await repo.createNote(canvasId, projectId, rect(5, { body: '本文', metadata: [{ label: '種別', value: '朱' }], tags: ['OCR'] }), userId);
    expect(n).toMatchObject({
      canvasId, projectId, shape: 'rect', points: null, b: [10, 5, 50, 25], body: '本文', bodyFormat: 'plain',
      metadata: [{ label: '種別', value: '朱' }], tags: ['OCR'], provenance: 'fixed', sourceRef: null,
      importBatch: null, createdBy: userId, updatedBy: userId,
    });
    expect(await repo.findNote(n.id)).toEqual(n);
    expect(await repo.findNote('nope')).toBeNull();
  });

  it('多角形は点を小数のまま持ち、外接矩形を導く', async () => {
    const pts: [number, number][] = [[10.5, 20.2], [10.5, 50.9], [40.1, 50.9], [40.1, 20.2]];
    const n = await repo.createNote(canvasId, projectId, { shape: 'polygon', points: pts, bodyFormat: 'html', body: '<b>x</b>' }, userId);
    expect(n.points).toEqual(pts);
    expect(n.b).toEqual([10, 20, 41, 51]);
    expect(n.bodyFormat).toBe('html');
  });

  it('不正な形は投げて、何も書かない', async () => {
    await expect(repo.createNote(canvasId, projectId, { shape: 'rect', b: [5, 5, 5, 9] }, userId)).rejects.toThrow();
    expect(await repo.listNotes(canvasId)).toEqual([]);
  });

  it('y1, x1 の順に並ぶ。コマごとにまとめて引ける', async () => {
    await repo.createNote(canvasId, projectId, rect(30), userId);
    await repo.createNote(canvasId, projectId, { shape: 'rect', b: [5, 10, 9, 15] }, userId);
    await repo.createNote(canvasId, projectId, { shape: 'rect', b: [1, 10, 9, 15] }, userId);
    expect((await repo.listNotes(canvasId)).map((n) => [n.b[1], n.b[0]])).toEqual([[10, 1], [10, 5], [30, 10]]);
    const m = await repo.listNotesByCanvases([canvasId, 'other']);
    expect(m.get(canvasId)).toHaveLength(3);
    expect(m.has('other')).toBe(false);
    expect((await repo.listNotesByCanvases([])).size).toBe(0);
  });
});

describe('updateNote', () => {
  it('変わらない更新は何も書かない (updated_at / updated_by が動かない)', async () => {
    const n = await repo.createNote(canvasId, projectId, rect(5, { body: 'a', tags: ['OCR'] }), userId);
    const r = await repo.updateNote(n.id, { body: 'a', tags: ['OCR'], b: n.b, metadata: [], provenance: 'fixed' }, 'someone-else');
    expect(r!.after).toEqual(r!.before);
    expect((await repo.findNote(n.id))!.updatedAt).toBe(n.updatedAt);
    expect((await repo.findNote(n.id))!.updatedBy).toBe(userId);
  });

  it('形・本文を変えると更新者と時刻が動く', async () => {
    const n = await repo.createNote(canvasId, projectId, rect(5), userId);
    await new Promise((r) => setTimeout(r, 5));
    const r = await repo.updateNote(n.id, { b: [0, 0, 100, 100], body: '直した' }, 'u2');
    expect(r!.before.b).toEqual([10, 5, 50, 25]);
    expect(r!.after).toMatchObject({ b: [0, 0, 100, 100], body: '直した', updatedBy: 'u2' });
    expect(r!.after.updatedAt > n.updatedAt).toBe(true);
  });

  it('矩形を多角形に替えられる', async () => {
    const n = await repo.createNote(canvasId, projectId, rect(5), userId);
    const r = await repo.updateNote(n.id, { shape: 'polygon', points: [[0, 0], [0, 10], [10, 10], [10, 0]] }, userId);
    expect(r!.after).toMatchObject({ shape: 'polygon', b: [0, 0, 10, 10] });
    const back = await repo.updateNote(n.id, { shape: 'rect', b: [1, 1, 5, 5] }, userId);
    expect(back!.after).toMatchObject({ shape: 'rect', points: null, b: [1, 1, 5, 5] });
  });

  it('無い注記は null', async () => {
    expect(await repo.updateNote('nope', { body: 'x' }, userId)).toBeNull();
  });
});

describe('deleteNote', () => {
  it('消せたら true、無ければ false', async () => {
    const n = await repo.createNote(canvasId, projectId, rect(5), userId);
    expect(await repo.deleteNote(n.id)).toBe(true);
    expect(await repo.deleteNote(n.id)).toBe(false);
    expect(await repo.findNote(n.id)).toBeNull();
  });
});

describe('bulkInsertNotes', () => {
  it('500 件を 100 変数の制限に触れず入れる。元の日時・人は残す', async () => {
    const inputs: NoteInput[] = Array.from({ length: 500 }, (_, i) => rect(i * 2, { sourceRef: `a${i}`, createdAt: '2020-01-01T00:00:00.000Z', createdBy: 'anno-user' }));
    expect(await repo.bulkInsertNotes(canvasId, projectId, inputs, userId, { importBatch: 'b1' })).toBe(500);
    const list = await repo.listNotes(canvasId);
    expect(list).toHaveLength(500);
    expect(list[0]).toMatchObject({ sourceRef: 'a0', importBatch: 'b1', createdAt: '2020-01-01T00:00:00.000Z', createdBy: 'anno-user' });
    expect(list[0].updatedAt).toBe('2020-01-01T00:00:00.000Z');
    expect(new Set(list.map((n) => n.id)).size).toBe(500);
  });

  it('501 件はチャンクをまたぐ。0 件は何もしない。1 件でも不正なら全部書かない', async () => {
    expect(await repo.bulkInsertNotes(canvasId, projectId, [], userId)).toBe(0);
    const inputs = Array.from({ length: 501 }, (_, i) => rect(i));
    expect(await repo.bulkInsertNotes(canvasId, projectId, inputs, userId)).toBe(501);
    await expect(repo.bulkInsertNotes(canvasId, projectId, [rect(1), { shape: 'polygon', points: [[0, 0]] }], userId)).rejects.toThrow();
    expect(await repo.listNotes(canvasId)).toHaveLength(501);
  });

  it('取り込み単位で取り消せる (ほかの取り込みと手書きは残る)', async () => {
    await repo.bulkInsertNotes(canvasId, projectId, [rect(1), rect(2)], userId, { importBatch: 'b1' });
    await repo.bulkInsertNotes(canvasId, projectId, [rect(3)], userId, { importBatch: 'b2' });
    await repo.createNote(canvasId, projectId, rect(4), userId);
    expect(await repo.deleteNotesByImportBatch('b1')).toBe(2);
    expect((await repo.listNotes(canvasId)).map((n) => n.importBatch)).toEqual(['b2', null]);
    expect(await repo.deleteNotesByImportBatch('b1')).toBe(0);
  });
});

describe('削除との連動', () => {
  it('コマを消すと注記も消える', async () => {
    await repo.createNote(canvasId, projectId, rect(1), userId);
    await repo.deleteCanvas(canvasId);
    expect(await repo.listNotes(canvasId)).toEqual([]);
  });

  it('史料を消すと、その史料のコマの注記だけ消える', async () => {
    const other = await repo.createSource({ projectId, title: '史料 B' });
    const c2 = await seedCanvas(repo, projectId, other.id, userId, canvasUrl('a', 1));
    await repo.createNote(canvasId, projectId, rect(1), userId);
    await repo.createNote(c2, projectId, rect(1), userId);
    await repo.deleteSource(sourceId);
    expect(await repo.listNotes(canvasId)).toEqual([]);
    expect(await repo.listNotes(c2)).toHaveLength(1);
  });

  it('プロジェクトを消すと注記も消える', async () => {
    await repo.createNote(canvasId, projectId, rect(1), userId);
    await repo.deleteProject(projectId);
    expect(await repo.listNotes(canvasId)).toEqual([]);
  });
});
