/**
 * 通知のテスト。
 *
 * 固定したいのは 3 点:
 *
 *   1. **自分の動きは自分に通知されない。** 自分が直したことを自分に知らせても意味がない。
 *   2. **関わっていないコマの動きは来ない。** 全部来ると通知の意味が消える。
 *   3. **参加前の履歴は未読にしない。** 参加した瞬間に何百件も未読になると誰も読まない。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Repository, User } from '../types';
import { canvasUrl, createTestRepo, seedCanvas, seedProject, seedUser } from '../testing/harness';

let repo: Repository;
let me: User;
let other: User;
let project: Project;
let sourceId: string;
let canvasId: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  const seeded = await seedProject(repo);
  me = seeded.owner;
  project = seeded.project;
  sourceId = seeded.source.id;
  canvasId = seeded.canvasId;
  other = await seedUser(repo, 'other', '別の人');
  await repo.setMemberRole(project.id, other.id, 'editor');
});

/**
 * 注記の編集そのものは activity を書かない (**書いているのは API ルート**)。
 * 通知は activity から導くので、ここでも同じように記録してから確かめる。
 */
const act = (userId: string, kind: 'char.add' | 'char.edit' | 'canvas.approve', canvas = canvasId) =>
  repo.logActivity(project.id, userId, [{ canvasId: canvas, kind, refId: 'x' }]);

/** 自分がこのコマに関わった跡を作る。 */
const touchByMe = () => act(me.id, 'char.add');

describe('通知の対象', () => {
  it('自分が関わったコマへの他の人の動きが来る', async () => {
    await touchByMe();
    await act(other.id, 'char.edit');

    const list = await repo.listNotifications(project.id, me.id, 30);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'activity', userId: other.id, what: 'char.edit', unread: true });
    expect(list[0].canvasLabel).toBeTypeOf('string');
  });

  it('位置も種類も変えずに確定した edit は「確認」として来る (修正と出さない)', async () => {
    await touchByMe();
    const box = { b: [10, 10, 50, 50], p: 'column', st: 'imported' };
    await repo.logActivity(project.id, other.id, [
      { canvasId, kind: 'kao.edit', refId: 'k1', before: box, after: { ...box, st: 'fixed' } },
      { canvasId, kind: 'kao.edit', refId: 'k2', before: box, after: { ...box, b: [12, 10, 50, 50], st: 'fixed' } },
    ]);

    const whats = (await repo.listNotifications(project.id, me.id, 30)).map((n) => n.what).sort();
    expect(whats).toEqual(['kao.confirm', 'kao.edit']);
  });

  it('自分の動きは自分に通知されない', async () => {
    await touchByMe();
    await act(me.id, 'char.edit');
    expect(await repo.listNotifications(project.id, me.id, 30)).toEqual([]);
  });

  it('関わっていないコマの動きは来ない', async () => {
    const another = await seedCanvas(repo, project.id, sourceId, me.id, canvasUrl('z', 9));
    await act(other.id, 'char.add', another);
    expect(await repo.listNotifications(project.id, me.id, 30)).toEqual([]);
  });

  it('コメントした相手のコマも「関わった」に入る', async () => {
    // 編集はしていないが、コメントを書いたコマ
    await repo.addComment({
      projectId: project.id,
      canvasId,
      userId: me.id,
      body: 'ここは「候」では',
    });
    await repo.addComment({
      projectId: project.id,
      canvasId,
      userId: other.id,
      body: 'たしかに',
    });

    const list = await repo.listNotifications(project.id, me.id, 30);
    expect(list.map((n) => n.kind)).toEqual(['comment']);
    expect(list[0].body).toBe('たしかに');
  });

  it('添削希望かどうかが分かる', async () => {
    await touchByMe();
    await repo.addComment({
      projectId: project.id,
      canvasId,
      userId: other.id,
      body: '読めません',
      asksHelp: true,
    });
    const list = await repo.listNotifications(project.id, me.id, 30);
    expect(list[0].what).toBe('comment.help');
  });

  it('他のプロジェクトの動きは混ざらない', async () => {
    await touchByMe();
    const b = await seedProject(repo, 'b');
    await repo.logActivity(b.project.id, b.owner.id, [{ canvasId: b.canvasId, kind: 'char.add' }]);
    expect(await repo.listNotifications(project.id, me.id, 30)).toHaveLength(0);
  });

  /**
   * 一括投入はコマ 1 枚ごとに控えと投入の記録を残す。数えると、投入した人は全コマに
   * 「関わった」ことになり、他の人には投入の全件が未読で届く (2026-10-04 の本番)。
   */
  const machine = (userId: string) =>
    repo.logActivity(project.id, userId, [
      { canvasId, kind: 'canvas.snapshot', refId: 'x' },
      { canvasId, kind: 'canvas.import' },
      { canvasId, kind: 'canvas.infer' },
    ]);

  it('他の人の一括投入・控え・推論は来ない', async () => {
    await touchByMe();
    await machine(other.id);
    expect(await repo.listNotifications(project.id, me.id, 30)).toHaveLength(0);
    expect(await repo.countUnreadByProject(me.id)).toEqual([]);
  });

  it('自分の一括投入だけでは「関わった」に入らない', async () => {
    await machine(me.id);
    await act(other.id, 'char.edit');
    expect(await repo.listNotifications(project.id, me.id, 30)).toHaveLength(0);
    expect(await repo.countUnreadNotifications(project.id, me.id)).toBe(0);
    expect(await repo.countUnreadByProject(me.id)).toEqual([]);
  });
});

describe('既読', () => {
  it('既読にすると未読が消える', async () => {
    // 起点を明示的に過去へ置く。既定の起点は「参加した日時」で、テストでは
    // シードと動きが同じミリ秒に入りうるため (時刻の分解能は ms)。
    await repo.markNotificationsRead(project.id, me.id, '2020-01-01T00:00:00.000Z');
    await touchByMe();
    await act(other.id, 'char.edit');
    expect(await repo.countUnreadNotifications(project.id, me.id)).toBe(1);

    await repo.markNotificationsRead(project.id, me.id);

    expect(await repo.countUnreadNotifications(project.id, me.id)).toBe(0);
    // 既読でも一覧からは消えない (後から読み返せる)
    const list = await repo.listNotifications(project.id, me.id, 30);
    expect(list).toHaveLength(1);
    expect(list[0].unread).toBe(false);
  });

  it('既読にした後の動きは未読になる', async () => {
    await touchByMe();
    await repo.markNotificationsRead(project.id, me.id, '2020-01-01T00:00:00.000Z');
    await act(other.id, 'char.edit');
    expect(await repo.countUnreadNotifications(project.id, me.id)).toBe(1);
  });

  it('参加前の動きは未読にならない', async () => {
    // 参加日時より前の履歴は、起点 (project_members.added_at) より古いので未読にならない。
    // 参加した瞬間に何百件も未読になると、誰も通知を読まなくなる。
    await touchByMe();
    const late = await seedUser(repo, 'late', '後から来た人');
    // 後から来た人自身の跡を先に作り、その後に参加させる
    await act(late.id, 'char.add');
    await act(other.id, 'char.edit');
    await repo.setMemberRole(project.id, late.id, 'editor');

    expect(await repo.countUnreadNotifications(project.id, late.id)).toBe(0);
  });
});

/**
 * 全プロジェクトの未読をまとめて数える (ヘッダとプロジェクト一覧のバッジ)。
 *
 * **プロジェクトごとに countUnreadNotifications を呼ばない**ための 1 本。
 * 数え方が本家とずれると「バッジは 3 なのに開くと 0」になるので、
 * 同じ入力に対して両者が一致することもここで固定する。
 */
describe('全プロジェクトの未読', () => {
  /**
   * 既読の起点を過去に置いてから動かす。既定の起点は参加日時で、テストでは
   * それが**同じミリ秒**に並ぶため未読にならない (時刻の分解能は ms)。
   * 本家のテストと同じ回避。
   */
  const EPOCH = '2020-01-01T00:00:00.000Z';

  it('未読のあるプロジェクトだけ返り、数は 1 本ずつ数えた値と一致する', async () => {
    await touchByMe();
    await repo.markNotificationsRead(project.id, me.id, EPOCH);
    await act(other.id, 'char.edit');

    const rows = await repo.countUnreadByProject(me.id);
    expect(rows).toEqual([
      { projectId: project.id, unread: await repo.countUnreadNotifications(project.id, me.id) },
    ]);
    expect(rows[0].unread).toBe(1);
  });

  it('未読が無ければ何も返さない (呼び出し側は「あれば出す」だけで済む)', async () => {
    await touchByMe();
    expect(await repo.countUnreadByProject(me.id)).toEqual([]);
  });

  it('参加していないプロジェクトは数えない', async () => {
    const stranger = await seedUser(repo, 'stranger', '別のプロジェクトの人');
    await touchByMe();
    await act(other.id, 'char.edit');
    expect(await repo.countUnreadByProject(stranger.id)).toEqual([]);
  });

  it('複数のプロジェクトをまたいで数える', async () => {
    const second = await seedProject(repo, 'b');
    await repo.setMemberRole(second.project.id, me.id, 'editor');
    // 2 つめでも「自分が関わったコマ」を作ってから、他の人に動いてもらう
    await repo.logActivity(second.project.id, me.id, [
      { canvasId: second.canvasId, kind: 'char.add', refId: 'x' },
    ]);
    await repo.markNotificationsRead(second.project.id, me.id, EPOCH);
    await repo.logActivity(second.project.id, second.owner.id, [
      { canvasId: second.canvasId, kind: 'char.edit', refId: 'x' },
    ]);

    await touchByMe();
    await repo.markNotificationsRead(project.id, me.id, EPOCH);
    await act(other.id, 'char.edit');

    const rows = await repo.countUnreadByProject(me.id);
    expect(new Map(rows.map((r) => [r.projectId, r.unread]))).toEqual(
      new Map([
        [project.id, 1],
        [second.project.id, 1],
      ]),
    );
  });

  it('既読にしたら消える', async () => {
    await touchByMe();
    await act(other.id, 'char.edit');
    await repo.markNotificationsRead(project.id, me.id);
    expect(await repo.countUnreadByProject(me.id)).toEqual([]);
  });
});
