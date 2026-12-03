/**
 * 編集履歴スライスのテスト。
 *
 * activity は監査ログではなく **それ自体が再学習の教師データ**なので、
 * 「追記しかしない」「時系列が id の降順で取れる」「before / after が壊れずに戻る」
 * の 3 つが崩れないことを見る。後付けが効かない記録なので、静かに欠けるのがいちばん困る。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { FakeD1Database } from '../testing/d1-fake';
import { D1_MAX_BOUND_PARAMS } from '../testing/d1-fake';
import type { Project, Repository, User } from '../types';
import { createTestRepo, seedProject } from '../testing/harness';

let repo: Repository;
let db: FakeD1Database;
let owner: User;
let project: Project;
let canvasId: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  canvasId = seeded.canvasId;
});

describe('記録', () => {
  it('複数件を一度に足せる (1 操作 = 1 batch)', async () => {
    db.clearQueryLog();
    await repo.logActivity(project.id, owner.id, [
      { canvasId, kind: 'char.add', refId: 'c1' },
      { canvasId, kind: 'char.edit', refId: 'c1', before: { text: '一' }, after: { text: '二' } },
      { canvasId: null, kind: 'canvas.status' },
    ]);

    const entries = await repo.listActivity(project.id, null, 10);
    expect(entries.map((e) => e.kind)).toEqual(['canvas.status', 'char.edit', 'char.add']);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('件数が増えても 1 文あたりの変数は増えない (1 件 1 文だから)', async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      canvasId,
      kind: 'char.edit' as const,
      refId: `c${i}`,
    }));
    db.clearQueryLog();
    await repo.logActivity(project.id, owner.id, many);

    expect((await repo.listActivity(project.id, null, 500)).length).toBe(200);
    expect(db.maxBoundParameters()).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it('空なら何もしない (空の batch を投げない)', async () => {
    db.clearQueryLog();
    await repo.logActivity(project.id, owner.id, []);
    expect(db.queries.length).toBe(0);
  });

  it('before / after は JSON で往復する', async () => {
    await repo.logActivity(project.id, owner.id, [
      {
        canvasId,
        kind: 'char.move',
        refId: 'c1',
        before: { b: [1, 2, 3, 4] },
        after: { b: [5, 6, 7, 8], text: '文', nested: { ok: true } },
      },
    ]);
    const [e] = await repo.listActivity(project.id, null, 1);
    expect(e.before).toEqual({ b: [1, 2, 3, 4] });
    expect(e.after).toEqual({ b: [5, 6, 7, 8], text: '文', nested: { ok: true } });
  });

  it('渡さなかった before / after は null (undefined を JSON にしない)', async () => {
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'char.add' }]);
    const [e] = await repo.listActivity(project.id, null, 1);
    expect(e.before).toBeNull();
    expect(e.after).toBeNull();
    expect(e.refId).toBeNull();
  });
});

describe('読み出し', () => {
  beforeEach(async () => {
    await repo.logActivity(project.id, owner.id, [
      { canvasId, kind: 'char.add' },
      { canvasId: null, kind: 'canvas.import' },
      { canvasId, kind: 'char.edit' },
    ]);
  });

  it('新しい順に返る (id の降順 = 時系列の逆順)', async () => {
    const entries = await repo.listActivity(project.id, null, 10);
    expect(entries.map((e) => e.kind)).toEqual(['char.edit', 'canvas.import', 'char.add']);
    expect(entries[0].id).toBeGreaterThan(entries[1].id);
  });

  it('コマで絞れる (エディタの右側に出す履歴)', async () => {
    const entries = await repo.listActivity(project.id, canvasId, 10);
    expect(entries.map((e) => e.kind)).toEqual(['char.edit', 'char.add']);
  });

  it('件数で切れる', async () => {
    expect((await repo.listActivity(project.id, null, 2)).length).toBe(2);
  });

  it('操作した人の名前を一緒に返す (履歴表示で N+1 を出さない)', async () => {
    const [e] = await repo.listActivity(project.id, null, 1);
    expect(e).toMatchObject({ userId: owner.id, userName: '所有者', projectId: project.id });
  });

  it('他のプロジェクトの履歴は混ざらない', async () => {
    const other = await seedProject(repo, 'b');
    await repo.logActivity(other.project.id, other.owner.id, [
      { canvasId: other.canvasId, kind: 'char.add' },
    ]);
    expect((await repo.listActivity(project.id, null, 100)).length).toBe(3);
  });
});
