/**
 * 復元ルートの HTTP としての振る舞い。
 *
 * **ここでしか捕まらないもの**を見る: 401 / 403 / 404 / 409 が本当にその番号で返るか。
 * 版の食い違いの判定そのものは `domain/revision.ts` のテストが固定しているが、
 * **それが 409 として外に出るか**は、ルートを起動するまで分からなかった
 * (docs/TODO.md H の「実害が出た例」がこれ)。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock はファイル先頭に巻き上げられるので、factory から外の変数は見えない。
// 動的 import で置き場だけを読む (置き場の中身は createRouteTest が入れる)。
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
import { makeChars, seedUser } from '@/storage/testing/harness';
import { POST } from './route';

let t: RouteTest;
let snapshotId: string;

beforeEach(async () => {
  t = await createRouteTest();
  await t.repo.bulkInsertAnnotations(t.canvasId, makeChars(3, (i) => `元${i}`), [], t.owner.id);
  const snap = await t.repo.takeSnapshot(t.canvasId, 'infer', t.owner.id);
  snapshotId = snap!.id;
  // 控えを取った後に推論が走った、という状況を作る
  await t.repo.replaceMachineChars(
    t.canvasId,
    makeChars(5, () => '別'),
    { detector: 'd', recognizer: null, method: 'm' },
    t.owner.id,
  );
});

const restore = (body?: unknown, apiKey?: string) =>
  callJson(POST, {
    method: 'POST',
    params: { id: t.canvasId, snapshotId },
    body: body ?? {},
    apiKey,
  });

describe('控えから戻す', () => {
  it('戻せる', async () => {
    const { status, body } = await restore();
    expect(status).toBe(200);
    expect(body).toMatchObject({ chars: 3, kaos: 0 });
    // 戻す前の状態も控える = 取り消しの取り消しができる
    expect(body.undoSnapshotId).toBeTypeOf('string');
    expect((await t.repo.listChars(t.canvasId)).map((c) => c.text)).toEqual(['元0', '元1', '元2']);
  });

  it('API キーでも同じ口を通る', async () => {
    const key = await t.issueApiKey(t.owner);
    anonymous(); // Cookie は無し。キーだけで通ること
    const { status } = await restore({}, key);
    expect(status).toBe(200);
  });

  it('資格情報が無ければ 401', async () => {
    anonymous();
    const { status, body } = await restore();
    expect(status).toBe(401);
    expect(body.error).toBeTypeOf('string');
  });
});

describe('版の食い違い', () => {
  it('開いていた版と食い違えば 409 (他人の編集を巻き込まない)', async () => {
    const canvas = await t.repo.findCanvas(t.canvasId);
    const { status, body } = await restore({ revision: canvas!.revision - 1 });
    expect(status).toBe(409);
    expect(body.error).toContain('他の人');
    // 弾いた以上、注記は 1 件も動いていないこと
    expect((await t.repo.listChars(t.canvasId)).length).toBe(5);
  });

  it('版が合っていれば通る', async () => {
    const canvas = await t.repo.findCanvas(t.canvasId);
    expect((await restore({ revision: canvas!.revision })).status).toBe(200);
  });

  it('revision を送らない呼び出し (CLI) は素通し', async () => {
    expect((await restore({})).status).toBe(200);
  });
});

describe('権限', () => {
  it('viewer は戻せない (404 — その ID の存在も漏らさない)', async () => {
    const viewer = await seedUser(t.repo, 'viewer1', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await restore()).status).toBe(404);
  });

  it('承認済みのコマを editor は戻せない (403)', async () => {
    // editor が承認を迂回して中身を入れ替えられると、承認の意味が消える
    const editor = await seedUser(t.repo, 'editor1', '編集者');
    await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
    await t.repo.setCanvasReview(t.canvasId, 'approved', t.owner.id, t.owner.id);

    t.as(editor);
    const { status, body } = await restore();
    expect(status).toBe(403);
    expect(body.error).toContain('レビュア');
  });

  it('承認済みでも reviewer なら戻せる', async () => {
    const reviewer = await seedUser(t.repo, 'reviewer1', 'レビュア');
    await t.repo.setMemberRole(t.project.id, reviewer.id, 'reviewer');
    await t.repo.setCanvasReview(t.canvasId, 'approved', t.owner.id, t.owner.id);

    t.as(reviewer);
    expect((await restore()).status).toBe(200);
  });
});

describe('見つからない場合', () => {
  it('他のコマの控え ID は通さない (404)', async () => {
    const other = await createRouteTest('b');
    await other.repo.bulkInsertAnnotations(other.canvasId, makeChars(1), [], other.owner.id);
    const otherSnap = await other.repo.takeSnapshot(other.canvasId, 'infer', other.owner.id);

    const { status } = await callJson(POST, {
      method: 'POST',
      params: { id: other.canvasId, snapshotId: snapshotId },
      body: {},
    });
    expect(status).toBe(404);
    expect(otherSnap).not.toBeNull();
  });

  it('無いコマは 404', async () => {
    const { status } = await callJson(POST, {
      method: 'POST',
      params: { id: 'no-such-canvas', snapshotId },
      body: {},
    });
    expect(status).toBe(404);
  });
});
