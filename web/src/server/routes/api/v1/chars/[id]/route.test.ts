/**
 * 文字 1 件の修正・削除の HTTP としての振る舞い。
 *
 * **ここは `activity` を書いているのがルートだけ**という非対称の受け皿でもある
 * (docs/TODO.md H)。storage 層の `updateChar` は履歴を書かないので、
 * ルート側で `logActivity` を呼び忘れても storage のテストは緑のまま通る。
 * そして履歴が無ければ通知も貢献の集計も動かない — **静かに壊れる**類の抜け。
 * 書き込みを storage に寄せる案もあったが、
 * 「何を history に残すか」はルートの文脈 (どのキーを before/after に入れるか) に
 * 依るので、**ルートのテストで押さえる**方を採った。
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
import { DELETE, PATCH } from './route';

let t: RouteTest;
let charId: string;

beforeEach(async () => {
  t = await createRouteTest();
  const c = await t.repo.addChar(
    t.canvasId,
    { b: [10, 20, 40, 60], text: '侯', provenance: 'auto', detScore: 0.9 },
    t.owner.id,
  );
  charId = c.id;
});

const patch = (body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id: charId }, body });

const activity = () => t.repo.listActivity(t.project.id, t.canvasId, 50);

describe('shownText', () => {
  it('shownText だけを渡すと、読みも出所も動かず shownText だけ入る (null で消せる)', async () => {
    const { status, body } = await patch({ shownText: '侯B' });
    expect(status).toBe(200);
    expect(body.char).toMatchObject({ text: '侯', provenance: 'auto', autoText: '侯', shownText: '侯B' });
    const cleared = await patch({ shownText: null });
    expect(cleared.body.char.shownText).toBeNull();
  });
});

describe('読みを直す', () => {
  it('直すと fixed になり、履歴が 1 件残る', async () => {
    const { status, body } = await patch({ t: '候' });
    expect(status).toBe(200);
    expect(body.char).toMatchObject({ text: '候', provenance: 'fixed' });

    const log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: 'char.edit', refId: charId, userId: t.owner.id });
  });

  it('モデルの読みは書き換えない (再学習で効く対を壊さない)', async () => {
    await patch({ t: '候' });
    const after = (await t.repo.listChars(t.canvasId))[0];
    expect(after.autoText).toBe('侯');
  });

  it('矩形だけ動かした時は char.move (何をしたかで履歴の種類が変わる)', async () => {
    const { status } = await patch({ b: [11, 21, 41, 61] });
    expect(status).toBe(200);
    expect((await activity())[0].kind).toBe('char.move');
  });

  it('b も t も無ければ 400', async () => {
    expect((await patch({})).status).toBe(400);
    // 弾いた以上、履歴も残らない
    expect(await activity()).toHaveLength(0);
  });

  it('壊れた矩形は 400 (x1 < x2 と y1 < y2)', async () => {
    expect((await patch({ b: [40, 60, 10, 20] })).status).toBe(400);
    expect((await patch({ b: [1, 2, 3] })).status).toBe(400);
    expect((await patch({ b: 'x' })).status).toBe(400);
  });

  it('無い注記は 404', async () => {
    expect((await callJson(PATCH, { method: 'PATCH', params: { id: 'nope' }, body: { t: 'x' } })).status).toBe(404);
  });
});

describe('権限', () => {
  it('viewer は直せない (404 — 存在も漏らさない)', async () => {
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);

    expect((await patch({ t: '候' })).status).toBe(404);
    expect((await t.repo.listChars(t.canvasId))[0].text).toBe('侯');
  });
});

describe('削除', () => {
  it('消すと履歴に消える前の値が残る (何を消したか分からなくならない)', async () => {
    const { status } = await callJson(DELETE, { method: 'DELETE', params: { id: charId } });
    expect(status).toBe(200);
    expect(await t.repo.listChars(t.canvasId)).toHaveLength(0);

    const log = await activity();
    expect(log[0]).toMatchObject({ kind: 'char.delete', refId: charId });
    expect(log[0].before).toMatchObject({ t: '侯' });
  });
});

describe('1 字ごとの項目 (attrs)', () => {
  beforeEach(async () => {
    await t.repo.updateProject(t.project.id, {
      fields: {
        source: [],
        canvas: [],
        region: [],
        note: [],
        char: [
          { label: '区分', name: null, type: 'text', options: [], default: '単漢字', required: false, hint: null },
          { label: '語彙', name: null, type: 'text', options: [], default: null, required: false, hint: null },
        ],
      },
    });
  });

  it('attrs だけなら provenance は動かず、履歴は char.attrs 1 件', async () => {
    const { status, body } = await patch({ attrs: { 語彙: '御下文', 区分: '単漢字' } });
    expect(status).toBe(200);
    expect(body.char).toMatchObject({ provenance: 'auto', attrs: { 語彙: '御下文' } });
    const log = await activity();
    expect(log.map((a) => a.kind)).toEqual(['char.attrs']);
    expect(log[0].after).toEqual({ a: { 語彙: '御下文' } });
    expect(log[0].before).toEqual({ a: null });
  });

  it('変わらなければ履歴を書かない', async () => {
    await patch({ attrs: { 区分: '単漢字' } });
    expect(await activity()).toHaveLength(0);
  });

  it('t と一緒なら fixed になり、両方の履歴が残る', async () => {
    const { body } = await patch({ t: '候', attrs: { 語彙: 'x' } });
    expect(body.char).toMatchObject({ text: '候', provenance: 'fixed', attrs: { 語彙: 'x' } });
    expect((await activity()).map((a) => a.kind).sort()).toEqual(['char.attrs', 'char.edit']);
  });

  it('何も無い・形が不正なら 400', async () => {
    expect((await patch({})).status).toBe(400);
    expect((await patch({ attrs: [] })).status).toBe(400);
    expect((await patch({ attrs: { a: 1 } })).status).toBe(400);
  });
});

describe('他の人が先に変えていたら上書きしない (expect)', () => {
  it('見ていた値のままなら保存する', async () => {
    const { status } = await patch({ t: '候', expect: { t: '侯', st: 'auto' } });
    expect(status).toBe(200);
  });

  it('先に別の人が直していたら 409 で今の値と名前を返し、書かない', async () => {
    const other = await seedUser(t.repo, 'other', '他の人');
    await t.repo.setMemberRole(t.project.id, other.id, 'editor');
    t.as(other);
    expect((await patch({ t: '候' })).status).toBe(200);
    t.as(t.owner);
    const { status, body } = await patch({ t: '', expect: { t: '侯', st: 'auto' } });
    expect(status).toBe(409);
    expect(body.current).toMatchObject({ text: '候', provenance: 'fixed' });
    expect(body.updatedByName).toBe('他の人');
    expect((await t.repo.findChar(charId))?.text).toBe('候');
  });
});
