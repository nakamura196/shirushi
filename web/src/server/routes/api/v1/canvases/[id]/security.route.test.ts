/**
 * 点検で見つかった穴を塞いだことの確認 (メールアドレス・他サイトからの書き込み・承認済みの削除・画像 URL)。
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
import { POST as postCanvases } from '../../projects/[id]/canvases/route';
import { GET as getProjectActivity } from '../../projects/[id]/activity/route';
import { GET as getHelp } from '../../projects/[id]/help/route';
import { GET as getCanvasActivity } from './activity/route';
import { GET as getComments, POST as postComment } from './comments/route';
import { DELETE as deleteCanvas } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

async function emailUserAsMember(role: 'editor' | 'reviewer' = 'editor') {
  const u = await t.repo.upsertEmailUser({ firebaseUid: 'fb', email: 'hanako@example.invalid' });
  // 2026-11 以前に作られた人は、名前の欄にアドレスがそのまま入っている。
  await t.db.prepare('UPDATE users SET name = email WHERE id = ?').bind(u.id).run();
  await t.repo.setMemberRole(t.project.id, u.id, role);
  return (await t.repo.findUser(u.id))!;
}

describe('他の人に見える名前にメールアドレスを出さない', () => {
  it('公開プロジェクトのコメントと履歴を、メンバー外の人が読んでもアドレスは出ない', async () => {
    const author = await emailUserAsMember();
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    t.as(author);
    await callJson(postComment, { params: { id: t.canvasId }, body: { body: 'こんにちは' } });
    await t.repo.logActivity(t.project.id, author.id, [{ canvasId: t.canvasId, kind: 'char.fix' as never }]);

    t.as(await seedUser(t.repo, 'outsider'));
    const comments = await callJson(getComments, { params: { id: t.canvasId } });
    expect(comments.status).toBe(200);
    // 名前はメンバー外に見せない (アドレスの @ の前も、本名も)
    expect(comments.body.comments[0].userName).toBe('');
    expect(comments.body.comments[0].body).toBe('こんにちは');

    const activity = await callJson(getProjectActivity, { params: { id: t.project.id } });
    expect(activity.status).toBe(200);
    expect(JSON.stringify(activity.body)).not.toContain('@example.invalid');
    const summary = await callJson(getProjectActivity, { params: { id: t.project.id }, query: { summary: 1 } });
    expect(JSON.stringify(summary.body)).not.toContain('@example.invalid');
  });
});

describe('作業者の名前をメンバー外に見せない', () => {
  async function writeAsMember() {
    const author = await seedUser(t.repo, 'author', '山田 花子');
    await t.repo.setMemberRole(t.project.id, author.id, 'editor');
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    t.as(author);
    await callJson(postComment, {
      params: { id: t.canvasId },
      body: { body: '見てください', asksHelp: true },
    });
    await t.repo.logActivity(t.project.id, author.id, [{ canvasId: t.canvasId, kind: 'char.fix' as never }]);
  }

  const readAll = async () =>
    JSON.stringify([
      await callJson(getComments, { params: { id: t.canvasId } }),
      await callJson(getProjectActivity, { params: { id: t.project.id } }),
      await callJson(getProjectActivity, { params: { id: t.project.id }, query: { summary: 1 } }),
      await callJson(getCanvasActivity, { params: { id: t.canvasId } }),
      await callJson(getHelp, { params: { id: t.project.id } }),
    ]);

  it('メンバー外の人には、どの経路でも名前が出ない', async () => {
    await writeAsMember();
    t.as(await seedUser(t.repo, 'outsider'));
    const all = await readAll();
    expect(all).toContain('見てください');
    expect(all).not.toContain('山田 花子');
  });

  it('閲覧のメンバーには名前が見える', async () => {
    await writeAsMember();
    const viewer = await seedUser(t.repo, 'viewer2');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect(await readAll()).toContain('山田 花子');
  });

  it('サイト管理者には名前が見える', async () => {
    await writeAsMember();
    const admin = await seedUser(t.repo, 'site-admin');
    await t.db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.id).run();
    t.as((await t.repo.findUser(admin.id))!);
    expect(await readAll()).toContain('山田 花子');
  });
});

describe('別のサイトからの書き込みを断る', () => {
  const send = (origin?: string, apiKey?: string) =>
    callJson(postComment, { params: { id: t.canvasId }, body: { body: 'x' }, origin, apiKey });

  it('セッションで別のサブドメインから送られたら 403', async () => {
    expect((await send('https://evil.ldas.jp')).status).toBe(403);
    expect((await send('null')).status).toBe(403);
  });

  it('同じサイトからの送信と、Origin の無い送信は通す', async () => {
    expect((await send('https://test.invalid')).status).toBe(201);
    expect((await send()).status).toBe(201);
  });

  it('API キーは止めない (ブラウザが自動で付けるものではないため)', async () => {
    const key = await t.issueApiKey(t.owner);
    expect((await send('https://evil.ldas.jp', key)).status).toBe(201);
  });
});

describe('承認済みのコマの削除', () => {
  beforeEach(async () => {
    await t.repo.setCanvasReview(t.canvasId, 'approved', t.owner.id, t.owner.id);
  });

  it('編集者は消せない', async () => {
    t.as(await emailUserAsMember('editor'));
    expect((await callJson(deleteCanvas, { method: 'DELETE', params: { id: t.canvasId } })).status).toBe(403);
    expect(await t.repo.findCanvas(t.canvasId)).not.toBeNull();
  });

  it('レビュアは消せる', async () => {
    t.as(await emailUserAsMember('reviewer'));
    expect((await callJson(deleteCanvas, { method: 'DELETE', params: { id: t.canvasId } })).status).toBe(200);
  });
});

describe('コマの画像 URL', () => {
  const post = (c: Record<string, unknown>) =>
    callJson(postCanvases, {
      params: { id: t.project.id },
      body: { sourceId: t.source.id, canvases: [{ width: 10, height: 10, ...c }] },
    });

  it('javascript: は断る', async () => {
    expect((await post({ imageUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await post({ imageUrl: 'https://example.invalid/a.jpg', thumbUrl: 'javascript:alert(1)' })).status).toBe(400);
  });

  it('http(s) は通す', async () => {
    expect((await post({ imageUrl: 'https://example.invalid/new.jpg' })).status).toBe(201);
  });
});
