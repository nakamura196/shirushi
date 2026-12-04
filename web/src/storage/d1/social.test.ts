/**
 * コメントとあっぱれのテスト。
 *
 * ここで固定したいのは 2 点:
 *
 *   1. **あっぱれは二重に押せない。** 数が「何人が良いと思ったか」を意味しなくなると、
 *      表示する価値そのものが消える。DB の主キーで防いでいることを確かめる。
 *   2. **注記を消してもコメントは残る。** 「この字は消していい」というやり取りの跡が
 *      消した瞬間に消えるのはおかしい。FK を張っていないことの裏返し。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Repository, User } from '../types';
import { createTestRepo, seedProject, seedUser } from '../testing/harness';

let repo: Repository;
let owner: User;
let project: Project;
let canvasId: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  canvasId = seeded.canvasId;
});

const comment = (over: Partial<Parameters<Repository['addComment']>[0]> = {}) =>
  repo.addComment({
    projectId: project.id,
    canvasId,
    userId: owner.id,
    body: 'これは「候」ではないでしょうか',
    ...over,
  });

describe('コメント', () => {
  it('コマに付けて古い順に読める', async () => {
    await comment({ body: '1 番目' });
    await comment({ body: '2 番目' });
    const list = await repo.listComments(canvasId);
    expect(list.map((c) => c.body)).toEqual(['1 番目', '2 番目']);
    expect(list[0].userName).toBe(owner.name);
  });

  it('注記を名指しできる (コマ全体への話とは区別される)', async () => {
    const chars = await repo.replaceMachineChars(
      canvasId,
      [{ b: [10, 10, 40, 40], text: '候' }],
      { detector: 'd', recognizer: null, method: 'test' },
      owner.id,
    );
    expect(chars.inserted).toBe(1);
    const char = (await repo.listChars(canvasId))[0];

    await comment({ targetKind: 'char', targetId: char.id });
    const [c] = await repo.listComments(canvasId);
    expect(c).toMatchObject({ targetKind: 'char', targetId: char.id });
  });

  it('名指しした注記を消してもコメントは残る', async () => {
    const char = await repo.addChar(canvasId, { b: [10, 10, 40, 40], text: '候' }, owner.id);
    await comment({ targetKind: 'char', targetId: char.id });

    await repo.deleteChar(char.id);

    const list = await repo.listComments(canvasId);
    expect(list).toHaveLength(1);
    expect(list[0].targetId).toBe(char.id);
  });

  it('解決すると閉じ、戻すと開く (削除ではない)', async () => {
    const c = await comment({ asksHelp: true });
    const reviewer = await seedUser(repo, 'reviewer', '査読者');

    const closed = await repo.setCommentResolved(c.id, true, reviewer.id);
    expect(closed).toMatchObject({ resolvedBy: reviewer.id });
    expect(closed!.resolvedAt).not.toBeNull();

    const reopened = await repo.setCommentResolved(c.id, false, reviewer.id);
    expect(reopened).toMatchObject({ resolvedAt: null, resolvedBy: null });
  });
});

describe('添削希望', () => {
  it('未解決のものだけを古い順に拾う', async () => {
    const first = await comment({ asksHelp: true, body: '古い依頼' });
    await comment({ asksHelp: true, body: '新しい依頼' });
    await comment({ body: '依頼ではないコメント' });
    await repo.setCommentResolved(first.id, true, owner.id);

    const help = await repo.listHelpRequests(project.id, 50);
    expect(help.map((h) => h.body)).toEqual(['新しい依頼']);
    // どのコマの話かが分かる形で返る
    expect(help[0].canvasLabel).toBeTypeOf('string');
    // どの資料 (校異では帖) の話かも分かる
    const cv = await repo.findCanvas(help[0].canvasId);
    const src = cv?.sourceId ? await repo.findSource(cv.sourceId) : null;
    expect(help[0].sourceTitle).toBe(src?.title ?? '');
  });

  it('他のプロジェクトのものは混ざらない', async () => {
    await comment({ asksHelp: true });
    const other = await seedProject(repo, 'b');
    expect(await repo.listHelpRequests(other.project.id, 50)).toEqual([]);
  });
});

describe('あっぱれ', () => {
  const target = { targetKind: 'canvas' as const, targetId: '' };

  it('同じ人が二度押しても数は増えない (外れる)', async () => {
    const t = { projectId: project.id, canvasId, ...target, targetId: canvasId, kind: 'exemplar' as const, userId: owner.id };
    expect(await repo.toggleMark(t)).toEqual({ marked: true, count: 1 });
    // 2 度目は取り消し。**二重に数えない**ことが数の意味を保つ
    expect(await repo.toggleMark(t)).toEqual({ marked: false, count: 0 });
    expect(await repo.toggleMark(t)).toEqual({ marked: true, count: 1 });
  });

  it('人が増えれば数が増える', async () => {
    const other = await seedUser(repo, 'other', '別の人');
    const base = { projectId: project.id, canvasId, ...target, targetId: canvasId, kind: 'exemplar' as const };
    await repo.toggleMark({ ...base, userId: owner.id });
    expect(await repo.toggleMark({ ...base, userId: other.id })).toEqual({
      marked: true,
      count: 2,
    });
  });

  it('自分が押したかどうかが分かる', async () => {
    const other = await seedUser(repo, 'other', '別の人');
    await repo.toggleMark({
      projectId: project.id,
      canvasId,
      ...target,
      targetId: canvasId,
      kind: 'exemplar' as const,
      userId: other.id,
    });

    expect(await repo.listMarks(canvasId, owner.id)).toEqual([
      { targetKind: 'canvas', targetId: canvasId, kind: 'exemplar', count: 1, mine: false },
    ]);
    expect((await repo.listMarks(canvasId, other.id))[0].mine).toBe(true);
    // 未ログインでも数は見える
    expect((await repo.listMarks(canvasId, null))[0].count).toBe(1);
  });

  it('貢献の集計には一切効かない (点にしない)', async () => {
    await repo.toggleMark({
      projectId: project.id,
      canvasId,
      ...target,
      targetId: canvasId,
      kind: 'exemplar' as const,
      userId: owner.id,
    });
    // 押しても押されても contributions は動かない。
    // 点にすると相互に押し合う談合が起きるため (§3.3)
    expect(await repo.contributions(project.id, null)).toEqual([]);
  });
});

describe('保留への返信', () => {
  let other: User;
  beforeEach(async () => {
    other = await seedUser(repo, 'other', '別の人');
    await repo.setMemberRole(project.id, other.id, 'editor');
  });

  const hold = () => comment({ body: '保留', targetKind: 'char', targetId: 'ch1', asksHelp: true });
  const reply = (parentId: string, userId: string, body = '返信') =>
    repo.addComment({ projectId: project.id, canvasId, userId, body, parentId });
  const unread = (u: User, canvas?: string) =>
    repo.listUnreadThreads(u.id, project.id, canvas ? { canvasId: canvas } : {});
  // created_at has millisecond resolution; keep ordering deterministic
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it('返信は親を指し、保留の一覧には出ない', async () => {
    const h = await hold();
    const r = await reply(h.id, other.id);
    expect(r.parentId).toBe(h.id);
    expect(h.parentId).toBeNull();
    const helps = await repo.listHelpRequests(project.id, 10);
    expect(helps.map((x) => x.id)).toEqual([h.id]);
    expect(helps[0].replyCount).toBe(1);
  });

  it('立てた人には、他の人の返信が未読になる', async () => {
    const h = await hold();
    expect(await unread(owner)).toEqual([]);
    await tick();
    await reply(h.id, other.id, 'こうです');
    const [t] = await unread(owner);
    expect(t).toMatchObject({ holdId: h.id, canvasId, body: '保留', lastReplierName: other.name });
    // 関わっていない人には出ない
    expect(await unread(other)).toEqual([]);
  });

  it('既読にすると消え、次の返信でまた未読になる', async () => {
    const h = await hold();
    await tick();
    await reply(h.id, other.id);
    await tick();
    await repo.markCommentRead(owner.id, h.id);
    expect(await unread(owner)).toEqual([]);
    await tick();
    await reply(h.id, other.id, 'もう一つ');
    expect(await unread(owner)).toHaveLength(1);
  });

  it('自分の返信は既読の扱い (自分の最後の発言より後の他人の返信だけが未読)', async () => {
    const h = await hold();
    await tick();
    await reply(h.id, other.id, '1');
    await tick();
    await reply(h.id, owner.id, '自分の返信');
    expect(await unread(owner)).toEqual([]);
    // 返信した人は参加者になる
    await tick();
    await reply(h.id, owner.id, '追記');
    expect(await unread(other)).toHaveLength(1);
  });

  it('解決済みの保留でも未読になり、コマで絞れる', async () => {
    const h = await hold();
    await tick();
    await reply(h.id, other.id);
    await repo.setCommentResolved(h.id, true, other.id, '原本どおり');
    expect(await unread(owner)).toHaveLength(1);
    expect(await unread(owner, canvasId)).toHaveLength(1);
    expect(await unread(owner, 'no-such-canvas')).toEqual([]);
  });

  it('解くと決め方が残り、開き直すと消える', async () => {
    const h = await hold();
    const solved = await repo.setCommentResolved(h.id, true, owner.id, '原本どおり');
    expect(solved).toMatchObject({ resolution: '原本どおり' });
    expect(solved?.resolvedAt).not.toBeNull();
    const reopened = await repo.setCommentResolved(h.id, false, owner.id, '無視される');
    expect(reopened).toMatchObject({ resolution: null, resolvedAt: null });
  });

  it('親を消すと返信も消える。他人の返信の数を数えられる', async () => {
    const h = await hold();
    const r = await reply(h.id, other.id);
    await reply(h.id, owner.id, '自分');
    expect(await repo.countRepliesFromOthers(h.id, owner.id)).toBe(1);
    await repo.deleteComment(h.id);
    expect(await repo.findComment(r.id)).toBeNull();
    expect(await repo.listComments(canvasId)).toEqual([]);
  });
});

describe('これまでの保留', () => {
  const addRows = async (texts: string[]) => {
    await repo.replaceMachineChars(
      canvasId,
      texts.map((text, i) => ({ b: [10, 10 + i * 40, 40, 40 + i * 40] as [number, number, number, number], text, readingOrder: i })),
      { detector: 'd', recognizer: null, method: 'test' },
      owner.id,
    );
    return repo.listChars(canvasId);
  };
  const hold = (targetId: string, body = '保留') => comment({ body, targetKind: 'char', targetId, asksHelp: true });

  it('解いたものも、返信と決め方と行の文字つきで、行の順に返す', async () => {
    const [r1, r2] = await addRows(['一行目', '二行目']);
    const later = await hold(r2.id, '二行目の保留');
    const first = await hold(r1.id, '一行目の保留');
    await repo.addComment({ projectId: project.id, canvasId, userId: owner.id, body: '返信', parentId: first.id });
    await repo.setCommentResolved(first.id, true, owner.id, '原本に合わせた');

    const all = await repo.listHoldThreads(project.id, { status: 'all', limit: 50 });
    // row order on the page, not the order the holds were written
    expect(all.map((h) => h.id)).toEqual([first.id, later.id]);
    expect(all[0]).toMatchObject({ rowText: '一行目', rowNumber: 1, resolution: '原本に合わせた', replyCount: 1 });
    expect(all[0].replies.map((r) => r.body)).toEqual(['返信']);
    expect(all[1]).toMatchObject({ rowText: '二行目', rowNumber: 2, replies: [] });

    expect((await repo.listHoldThreads(project.id, { status: 'open', limit: 50 })).map((h) => h.id)).toEqual([later.id]);
    expect((await repo.listHoldThreads(project.id, { status: 'resolved', limit: 50 })).map((h) => h.id)).toEqual([first.id]);
  });

  it('行が消されても保留は残り、行の文字は null になる', async () => {
    const [r1] = await addRows(['消す行']);
    const h = await hold(r1.id);
    await repo.deleteChar(r1.id);
    const [t] = await repo.listHoldThreads(project.id, { status: 'all', limit: 50 });
    expect(t.id).toBe(h.id);
    expect(t.rowText).toBeNull();
    expect(t.rowNumber).toBeNull();
  });

  it('limit で切っても、返信はその保留の分だけ付く', async () => {
    const [r1, r2] = await addRows(['一', '二']);
    const a = await hold(r1.id);
    const b = await hold(r2.id);
    await repo.addComment({ projectId: project.id, canvasId, userId: owner.id, body: 'a への返信', parentId: a.id });
    await repo.addComment({ projectId: project.id, canvasId, userId: owner.id, body: 'b への返信', parentId: b.id });
    const [only] = await repo.listHoldThreads(project.id, { status: 'all', limit: 1 });
    expect(only.id).toBe(a.id);
    expect(only.replies.map((r) => r.body)).toEqual(['a への返信']);
  });

  it('一覧用は返信を付けず、最後に動いた日を返す', async () => {
    const [r1] = await addRows(['一行目']);
    const h = await hold(r1.id);
    await repo.addComment({ projectId: project.id, canvasId, userId: owner.id, body: '返信', parentId: h.id });
    const [s] = await repo.listHoldSummaries(project.id, { status: 'all', limit: 50 });
    expect(s).toMatchObject({ id: h.id, rowText: '一行目', rowNumber: 1, replyCount: 1 });
    expect('replies' in s).toBe(false);
    const reply = (await repo.listComments(canvasId)).find((c) => c.parentId === h.id)!;
    expect(s.lastActivityAt).toBe(reply.createdAt);
    const resolved = await repo.setCommentResolved(h.id, true, owner.id, null);
    const [after] = await repo.listHoldSummaries(project.id, { status: 'all', limit: 50 });
    expect(after.lastActivityAt).toBe(resolved!.resolvedAt);
  });

  it('1 件の保留を、返信と行の枠と画像つきで返す。保留でないものは null', async () => {
    const [r1] = await addRows(['一行目']);
    const h = await hold(r1.id, '迷った');
    const reply = await repo.addComment({ projectId: project.id, canvasId, userId: owner.id, body: '返信', parentId: h.id });
    const d = await repo.getHoldDetail(project.id, h.id);
    expect(d).toMatchObject({ id: h.id, body: '迷った', rowText: '一行目', rowNumber: 1, rowBox: [10, 10, 40, 40] });
    expect(d!.replies.map((r) => r.body)).toEqual(['返信']);
    expect(d!.imageUrl).toBeTruthy();
    expect(d!.imageWidth).toBeGreaterThan(0);

    expect(await repo.getHoldDetail(project.id, reply.id)).toBeNull();
    expect(await repo.getHoldDetail(project.id, 'nope')).toBeNull();
    expect(await repo.getHoldDetail('other-project', h.id)).toBeNull();
    const plain = await comment({ body: 'ただのコメント' });
    expect(await repo.getHoldDetail(project.id, plain.id)).toBeNull();
  });

  it('行が消された保留は、枠が null', async () => {
    const [r1] = await addRows(['消す行']);
    const h = await hold(r1.id);
    await repo.deleteChar(r1.id);
    const d = await repo.getHoldDetail(project.id, h.id);
    expect(d).toMatchObject({ rowText: null, rowNumber: null, rowBox: null });
  });

  it('他のプロジェクトのものは混ざらない', async () => {
    await hold('ch1');
    const other = await seedProject(repo, 'b');
    expect(await repo.listHoldThreads(other.project.id, { status: 'all', limit: 50 })).toEqual([]);
  });
});
