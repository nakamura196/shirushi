/**
 * コメントルートの HTTP としての振る舞い。
 *
 * ここで見たいのは 2 つ。
 *   1. **読めることと書けることは別。** 公開プロジェクトは未参加でも読めるが、
 *      書けるのはメンバーだけ (403)。`role === null` を弾く 1 行が効いているか。
 *   2. **入力の検証が 400 として外に出るか。** 空の本文、長すぎる本文、
 *      「名指しの片方だけ」— どれも DB に入れてしまうと後から直せない。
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

import { anonymous, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { seedUser } from '@/storage/testing/harness';
import { GET, POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

const post = (body: unknown) =>
  callJson(POST, { method: 'POST', params: { id: t.canvasId }, body });

const list = () => callJson(GET, { params: { id: t.canvasId } });

describe('書き込み', () => {
  it('メンバーは書ける', async () => {
    const { status, body } = await post({ body: 'この字が読めない' });
    expect(status).toBe(201);
    expect(body.comment).toMatchObject({ body: 'この字が読めない', asksHelp: false });
  });

  it('注記を名指しできる (みんなで翻刻と違い、字そのものに刺せる)', async () => {
    const char = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '侯' }, t.owner.id);
    const { status, body } = await post({
      body: '「候」ではないか',
      targetKind: 'char',
      targetId: char.id,
      asksHelp: true,
    });
    expect(status).toBe(201);
    expect(body.comment).toMatchObject({ targetKind: 'char', targetId: char.id, asksHelp: true });
  });

  it('名指しが片方だけなら 400 (何を指しているかが消える)', async () => {
    expect((await post({ body: 'x', targetKind: 'char' })).status).toBe(400);
    expect((await post({ body: 'x', targetId: 'ch1' })).status).toBe(400);
  });

  it('知らない targetKind は 400', async () => {
    expect((await post({ body: 'x', targetKind: 'line', targetId: 'l1' })).status).toBe(400);
  });

  it('空の本文は 400', async () => {
    expect((await post({ body: '   ' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('長すぎる本文は 400 (4000 文字まで)', async () => {
    expect((await post({ body: 'あ'.repeat(4001) })).status).toBe(400);
  });
});

describe('返信 (parentId)', () => {
  it('保留に返信でき、対象を引き継ぎ、asksHelp は常に false', async () => {
    const char = await t.repo.addChar(t.canvasId, { b: [1, 2, 3, 4], text: '侯' }, t.owner.id);
    const hold = (await post({ body: '迷う', targetKind: 'char', targetId: char.id, asksHelp: true })).body.comment;
    const { status, body } = await post({ body: '合っています', parentId: hold.id, asksHelp: true, targetKind: 'kao', targetId: 'x' });
    expect(status).toBe(201);
    expect(body.comment).toMatchObject({
      parentId: hold.id,
      targetKind: 'char',
      targetId: char.id,
      asksHelp: false,
    });
  });

  it('返信への返信は 400', async () => {
    const hold = (await post({ body: '迷う', asksHelp: true })).body.comment;
    const reply = (await post({ body: '1', parentId: hold.id })).body.comment;
    expect((await post({ body: '2', parentId: reply.id })).status).toBe(400);
  });

  it('存在しない親・別のコマの親は 400', async () => {
    expect((await post({ body: 'x', parentId: 'nope' })).status).toBe(400);
    const other = await t.repo.addComment({
      projectId: t.project.id,
      canvasId: 'another-canvas',
      userId: t.owner.id,
      body: '別コマ',
    }).catch(() => null);
    if (other) expect((await post({ body: 'x', parentId: other.id })).status).toBe(400);
  });

  it('メンバー外は返信できない (403)', async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    const hold = (await post({ body: '迷う', asksHelp: true })).body.comment;
    t.as(await seedUser(t.repo, 'outsider', '通りすがり'));
    expect((await post({ body: 'x', parentId: hold.id })).status).toBe(403);
  });
});

describe('公開プロジェクトの読み書き', () => {
  beforeEach(async () => {
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
  });

  it('参加していなくても読める', async () => {
    const outsider = await seedUser(t.repo, 'outsider', '通りすがり');
    await post({ body: 'メンバーの発言' });

    t.as(outsider);
    const { status, body } = await list();
    expect(status).toBe(200);
    expect(body.comments).toHaveLength(1);
  });

  it('読めても書けない (403)', async () => {
    const outsider = await seedUser(t.repo, 'outsider', '通りすがり');
    t.as(outsider);
    const { status, body } = await post({ body: '横から失礼' });
    expect(status).toBe(403);
    expect(body.error).toContain('メンバー');
  });

  it('ログインしていなければ 401 (読みも通さない)', async () => {
    // 未ログインの閲覧は画面側の経路。API は資格情報を必ず求める
    anonymous();
    expect((await list()).status).toBe(401);
  });
});

describe('非公開プロジェクト', () => {
  it('参加していない人には存在も見せない (404)', async () => {
    const outsider = await seedUser(t.repo, 'outsider', '通りすがり');
    t.as(outsider);
    expect((await list()).status).toBe(404);
    expect((await post({ body: 'x' })).status).toBe(404);
  });
});
