/**
 * 文字を 1 つ足す POST の振る舞い。
 *
 * 通常の手描き経路 (b/t/o だけ) に加えて、**取り消し (C1) が消した文字を元の姿で
 * 戻すための拡張** (`provenance` / `detScore` / `recScore` / `autoText` / `autoB`)
 * をここで確かめる。この拡張が壊れると、削除の取り消しが「人が描いた」ことになって
 * しまい、auto_text の対 (docs/DATA_MODEL.md) が復元されない。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/storage', () => ({
  getRepository: async () => (await import('@/lib/testing/route-harness')).routeState.repo,
}));
vi.mock('@/auth/session', () => ({
  readSession: async () => ({
    userId: (await import('@/lib/testing/route-harness')).routeState.userId,
    sessionVersion: 0,
  }),
}));

import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedUser } from '@/storage/testing/harness';
import { DELETE, PATCH, POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const post = (body: unknown) => callJson(POST, { method: 'POST', params: { id: t.canvasId }, body });

describe('手描きの追加 (既定)', () => {
  it('provenance を渡さなければ fixed になる (人が描いた)', async () => {
    const { status, body } = await post({ b: [1, 2, 30, 40], t: '候', o: 0 });
    expect(status).toBe(201);
    expect(body.char).toMatchObject({ text: '候', provenance: 'fixed' });
    expect(body.char.autoText).toBeNull();
    expect(body.char.autoB).toBeNull();
  });
});

describe('取り消し (C1) の復元経路', () => {
  it('provenance / autoText / autoB を明示すると、そのとおりに入る', async () => {
    const { status, body } = await post({
      b: [1, 2, 30, 40],
      t: '候',
      o: 3,
      provenance: 'auto',
      detScore: 0.87,
      recScore: 0.6,
      autoText: '侯',
      autoB: [0, 1, 29, 39],
    });
    expect(status).toBe(201);
    expect(body.char).toMatchObject({
      text: '候',
      provenance: 'auto',
      detScore: 0.87,
      recScore: 0.6,
      autoText: '侯',
      autoB: [0, 1, 29, 39],
    });
  });

  it('壊れた provenance は 400', async () => {
    const { status } = await post({ b: [1, 2, 30, 40], provenance: 'bogus' });
    expect(status).toBe(400);
  });

  it('autoB が壊れた形なら 400 (requireBox の検証を通す)', async () => {
    const { status } = await post({ b: [1, 2, 30, 40], autoB: [1, 2, 3] });
    expect(status).toBe(400);
  });
});

describe('権限', () => {
  it('viewer は足せない (404)', async () => {
    const { seedUser } = await import('@/storage/testing/harness');
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await post({ b: [1, 2, 30, 40] })).status).toBe(404);
  });
});

describe('機械の文字をまとめて消す (DELETE)', () => {
  const del = () => callJson(DELETE, { method: 'DELETE', params: { id: t.canvasId } });

  it('auto だけ消え、人手の fixed と花押は残る。控えから元に戻せる', async () => {
    await post({ b: [0, 0, 10, 10], t: '北', provenance: 'auto' });
    await post({ b: [0, 20, 10, 30], t: '条', provenance: 'auto' });
    await post({ b: [0, 40, 10, 50], t: '候' }); // 手描き = fixed
    await t.repo.addKao(t.canvasId, { b: [50, 50, 90, 90], person: '' }, t.owner.id);

    const { status, body } = await del();
    expect(status).toBe(200);
    expect(body).toMatchObject({ deleted: 2, kept: 1 });
    expect(body.snapshotId).toEqual(expect.any(String));

    const chars = await t.repo.listChars(t.canvasId);
    expect(chars.map((c) => c.text)).toEqual(['候']);
    expect(await t.repo.listKaos(t.canvasId)).toHaveLength(1);

    await t.repo.restoreSnapshot(body.snapshotId, t.owner.id);
    expect(await t.repo.listChars(t.canvasId)).toHaveLength(3);
  });

  it('viewer は消せない (404)', async () => {
    const { seedUser } = await import('@/storage/testing/harness');
    const viewer = await seedUser(t.repo, 'viewer2', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await del()).status).toBe(404);
  });
});

describe('PATCH: 複数の字の項目をまとめて直す', () => {
  const patchBulk = (body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id: t.canvasId }, body });
  let ids: string[];
  beforeEach(async () => {
    for (let i = 0; i < 3; i++) {
      await t.repo.addChar(t.canvasId, { b: [0, i * 10, 9, i * 10 + 9], text: '文', readingOrder: i }, t.owner.id);
    }
    ids = (await t.repo.listChars(t.canvasId)).map((c) => c.id);
  });

  it('変わった字だけ返し、字ごとに履歴を残す', async () => {
    await patchBulk({ ids: [ids[0]], attrs: { 語彙: 'a' } });
    const { status, body } = await patchBulk({ ids, attrs: { 語彙: 'a', 備考: 'n' } });
    expect(status).toBe(200);
    expect(body.chars).toHaveLength(3);
    const log = (await t.repo.listActivity(t.project.id, t.canvasId, 50)).filter((a) => a.kind === 'char.attrs');
    expect(log).toHaveLength(4);
  });

  it('このコマの字でない ID は 400 で何も書かない', async () => {
    const r = await patchBulk({ ids: [ids[0], 'foreign'], attrs: { 語彙: 'a' } });
    expect(r.status).toBe(400);
    expect((await t.repo.findChar(ids[0]))!.attrs).toBeNull();
  });

  it('入力の検証', async () => {
    expect((await patchBulk({ ids: [], attrs: { a: 'b' } })).status).toBe(400);
    expect((await patchBulk({ ids: Array.from({ length: 501 }, (_, i) => `x${i}`), attrs: { a: 'b' } })).status).toBe(400);
    expect((await patchBulk({ ids, attrs: 'x' })).status).toBe(400);
  });

  it('メンバーでない人は入れない (404)', async () => {
    t.as(await seedUser(t.repo, 'outsider'));
    expect((await patchBulk({ ids, attrs: { a: 'b' } })).status).toBe(404);
  });

  it('POST の attrs で消した字を戻せる', async () => {
    const { body } = await post({ b: [1, 1, 5, 5], t: '字', attrs: { 語彙: 'v' } });
    expect(body.char.attrs).toEqual({ 語彙: 'v' });
  });
});
