/**
 * プロジェクト・メンバー・招待のスライスのテスト。
 *
 * 招待の引き換え (`claimInvites`) が要。Firestore 版では「招待された本人はまだ
 * プロジェクトを読めない」ため読まずに書く必要があり、その整合性をルールで書いていた。
 * サーバがある今はログイン直後に 1 回呼ぶだけで済む — その 1 回が正しいことを、
 * **既にメンバーだった場合を含めて**押さえる。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Repository } from '../types';
import { canvasUrl, createTestRepo, makeChars, seedCanvas, seedProject, seedUser } from '../testing/harness';

let repo: Repository;

beforeEach(() => {
  repo = createTestRepo().repo;
});

describe('プロジェクト', () => {
  it('作った人がそのまま owner のメンバーになる', async () => {
    const owner = await seedUser(repo, 'owner');
    const p = await repo.createProject(owner.id, '中世文書', '試し');

    expect(p).toMatchObject({ title: '中世文書', ownerId: owner.id, visibility: 'private', license: 'CC-BY-4.0' });
    expect(await repo.roleOf(p.id, owner.id)).toBe('owner');
    expect((await repo.listMembers(p.id)).map((m) => m.userId)).toEqual([owner.id]);
  });

  it('一覧はコマ数と文字数を数えて返す (プロジェクト選択の目安)', async () => {
    const { owner, project, canvasId } = await seedProject(repo);
    await repo.bulkInsertAnnotations(canvasId, makeChars(4), [], owner.id);

    const list = await repo.listProjectsForUser(owner.id);
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ id: project.id, role: 'owner', nCanvases: 1, nChars: 4 });
  });

  it('一覧は承認したコマの数と、代表の画像 (先頭の史料の先頭のコマ) を 1 回の問い合わせで返す', async () => {
    const { owner, project, source, canvasId } = await seedProject(repo);
    const second = await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('cv', 1), { sortOrder: 1, label: 'ウラ' });
    // 並びが後ろの史料に先頭のコマがあっても、代表にはならない
    const later = await repo.createSource({ projectId: project.id, title: '史料 B' });
    await seedCanvas(repo, project.id, later.id, owner.id, canvasUrl('cv', 2));
    await repo.setCanvasStatus(second, 'approved', owner.id);
    await repo.setCanvasStatus(canvasId, 'needs_review', owner.id);

    const [p] = await repo.listProjectsForUser(owner.id);
    expect(p).toMatchObject({ nCanvases: 3, nApproved: 1 });
    expect(p.coverUrl).toBe(canvasUrl('a', 0));

    const admin = await seedUser(repo, 'admin');
    const all = await repo.listAllProjects(admin.id);
    expect(all[0]).toMatchObject({ nApproved: 1, coverUrl: canvasUrl('a', 0) });
  });

  it('thumb_url があればそれを代表にする。コマが無いプロジェクトは null で 0 件', async () => {
    const { owner, project, source } = await seedProject(repo);
    await seedCanvas(repo, project.id, source.id, owner.id, canvasUrl('th', 0), { sortOrder: -1, thumbUrl: 'https://example.invalid/t.jpg' });
    expect((await repo.listProjectsForUser(owner.id))[0].coverUrl).toBe('https://example.invalid/t.jpg');

    const empty = await repo.createProject(owner.id, '空', '');
    const row = (await repo.listProjectsForUser(owner.id)).find((x) => x.id === empty.id)!;
    expect(row).toMatchObject({ nCanvases: 0, nApproved: 0, coverUrl: null });
  });

  it('一覧の最新の作業は人の作業だけを見る (一括投入・控え・推論は飛ばす)', async () => {
    const { owner, project, canvasId } = await seedProject(repo);
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'canvas.import' }]);
    expect((await repo.listProjectsForUser(owner.id))[0].lastActivity).toBeNull();

    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'char.edit', refId: 'c1' }]);
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'canvas.snapshot' }]);
    const [p] = await repo.listProjectsForUser(owner.id);
    expect(p.lastActivity).toMatchObject({ kind: 'char.edit', userId: owner.id, userName: owner.name, canvasId });
    expect(p.lastActivity?.canvasLabel).not.toBeUndefined();

    const admin = await seedUser(repo, 'admin');
    expect((await repo.listAllProjects(admin.id))[0].lastActivity?.kind).toBe('char.edit');
  });

  it('管理者向けの全件一覧は、参加していないプロジェクトも作成者つきで返す', async () => {
    const { owner, project } = await seedProject(repo);
    const admin = await seedUser(repo, 'admin');

    expect(admin.isAdmin).toBe(false);
    const list = await repo.listAllProjects(admin.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: project.id, role: null, ownerName: owner.name, nCanvases: 1 });
    expect((await repo.listAllProjects(owner.id))[0].role).toBe('owner');
  });

  it('公開一覧には公開プロジェクトだけが出る', async () => {
    const a = await seedProject(repo, 'a');
    await seedProject(repo, 'b');
    expect(await repo.listPublicProjects()).toEqual([]);

    await repo.updateProject(a.project.id, { visibility: 'public' });
    const list = await repo.listPublicProjects();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: a.project.id, visibility: 'public', nCanvases: 1 });
  });

  it('参加していないプロジェクトは一覧に出ない', async () => {
    await seedProject(repo, 'a');
    const outsider = await seedUser(repo, 'outsider');
    expect(await repo.listProjectsForUser(outsider.id)).toEqual([]);
  });

  it('部分更新は渡した項目だけ変え、版を上げる', async () => {
    const { project } = await seedProject(repo);
    await repo.updateProject(project.id, { visibility: 'public', attribution: '東京大学史料編纂所' });

    const after = await repo.findProject(project.id);
    expect(after).toMatchObject({
      title: project.title, // 触っていない項目は元のまま
      visibility: 'public',
      attribution: '東京大学史料編纂所',
      revision: project.revision + 1,
    });
  });

  it('空の更新は何もしない (空の SET 句を作って落ちない)', async () => {
    const { project } = await seedProject(repo);
    await repo.updateProject(project.id, {});
    expect(await repo.findProject(project.id)).toMatchObject({ revision: project.revision });
  });

  describe('kaos 層の語彙 (migrations/0015)', () => {
    it('新規プロジェクトは未設定 (null) — 花押の従来文言のまま', async () => {
      const { project } = await seedProject(repo);
      expect(project).toMatchObject({
        objectLabel: null,
        personLabel: null,
        personPlaceholder: null,
        rejectReasons: null,
      });
    });

    it('日本語だけの入力 (英語は空文字) がそのまま往復する', async () => {
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, {
        objectLabel: { ja: '顔', en: '' },
        personLabel: { ja: '検出対象', en: '' },
        personPlaceholder: { ja: '例: 人物 A', en: '' },
        rejectReasons: [{ ja: '顔でない', en: '' }],
      });
      const after = await repo.findProject(project.id);
      expect(after).toMatchObject({
        objectLabel: { ja: '顔', en: '' },
        personLabel: { ja: '検出対象', en: '' },
        personPlaceholder: { ja: '例: 人物 A', en: '' },
        rejectReasons: [{ ja: '顔でない', en: '' }],
      });
    });

    it('null を渡すと未設定に戻る', async () => {
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, { objectLabel: { ja: '顔', en: 'face' } });
      expect((await repo.findProject(project.id))?.objectLabel).toEqual({ ja: '顔', en: 'face' });

      await repo.updateProject(project.id, { objectLabel: null });
      expect((await repo.findProject(project.id))?.objectLabel).toBeNull();
    });
  });

  describe('プロジェクトのタスク定義 (migrations/0016)', () => {
    it('新規プロジェクトは 3 列すべて未設定 (null) — 0016 より前と同じ挙動', async () => {
      const { project } = await seedProject(repo);
      expect(project).toMatchObject({ layers: null, regionClasses: null, detectors: null });
    });

    it('使う層が往復する', async () => {
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, { layers: { chars: false, regions: true } });
      expect((await repo.findProject(project.id))?.layers).toEqual({ chars: false, regions: true });
      await repo.updateProject(project.id, { layers: null });
      expect((await repo.findProject(project.id))?.layers).toBeNull();
    });

    it('両方 false は読み戻しで未設定に倒す (何も注記できない画面を作らない)', async () => {
      // 受け口 (API route) では 400 にするが、手で SQL を書かれた場合でも
      // 画面が「何もできない箱」にならないよう、読む側でも守る。
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, { layers: { chars: false, regions: false } });
      expect((await repo.findProject(project.id))?.layers).toBeNull();
    });

    it('クラス一覧が往復する (色・キー・クラスごとの却下理由まで)', async () => {
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, {
        regionClasses: [
          { id: 'face', name: { ja: '顔', en: 'face' }, color: '#c2410c', key: '1', reasons: [{ ja: '人形', en: 'doll' }] },
          { id: 'seal', name: { ja: '印章', en: '' }, color: null, key: null, reasons: null },
        ],
      });
      expect((await repo.findProject(project.id))?.regionClasses).toEqual([
        { id: 'face', name: { ja: '顔', en: 'face' }, color: '#c2410c', key: '1', reasons: [{ ja: '人形', en: 'doll' }] },
        { id: 'seal', name: { ja: '印章', en: '' }, color: null, key: null, reasons: null },
      ]);
    });

    it('壊れた値・重複した id はプロジェクト画面を落とさず捨てる', async () => {
      const { project } = await seedProject(repo);
      // 手で書かれた JSON や、古い版が書いた値を読み戻す状況を想定する。
      await repo.updateProject(project.id, {
        regionClasses: [
          { id: 'face', name: { ja: '顔', en: '' }, color: 'red', key: 'ab', reasons: [] },
          { id: 'face', name: { ja: '顔 2', en: '' }, color: null, key: null, reasons: null },
          { id: '', name: { ja: '名無し', en: '' }, color: null, key: null, reasons: null },
        ] as never,
      });
      const after = await repo.findProject(project.id);
      // 1 件だけ残る。色は `#rrggbb` でないので落ち、キーは 1 文字でないので落ち、
      // 空の理由は「未設定」に倒れ、重複 id と空 id の行は捨てられる。
      expect(after?.regionClasses).toEqual([
        { id: 'face', name: { ja: '顔', en: '' }, color: null, key: null, reasons: null },
      ]);
    });

    it('検出器が往復し、両方 null なら未設定に倒れる', async () => {
      const { project } = await seedProject(repo);
      await repo.updateProject(project.id, { detectors: { char: 'komonjo', region: 'face', note: null } });
      expect((await repo.findProject(project.id))?.detectors).toEqual({ char: 'komonjo', region: 'face', note: null });
      await repo.updateProject(project.id, { detectors: { char: null, region: null, note: null } });
      expect((await repo.findProject(project.id))?.detectors).toBeNull();
    });
  });

  it('削除は配下を全部連れていく (孤児の注記を残さない)', async () => {
    const { owner, project, source, canvasId } = await seedProject(repo);
    await repo.bulkInsertAnnotations(canvasId, makeChars(3), [{ b: [1, 2, 3, 4] }], owner.id);
    await repo.invite(project.id, 'guest@example.invalid', 'editor', owner.id);
    await repo.logActivity(project.id, owner.id, [{ canvasId, kind: 'canvas.import' }]);

    await repo.deleteProject(project.id);

    expect(await repo.findProject(project.id)).toBeNull();
    expect(await repo.findSource(source.id)).toBeNull();
    expect(await repo.findCanvas(canvasId)).toBeNull();
    expect((await repo.listChars(canvasId)).length).toBe(0);
    expect((await repo.listKaos(canvasId)).length).toBe(0);
    expect((await repo.listActivity(project.id, null, 10)).length).toBe(0);
    expect(await repo.roleOf(project.id, owner.id)).toBeNull();
  });
});

describe('メンバー', () => {
  it('役割の付け替えは同じ行を書き換える (二重登録しない)', async () => {
    const { project } = await seedProject(repo);
    const u = await seedUser(repo, 'member');

    await repo.setMemberRole(project.id, u.id, 'editor');
    await repo.setMemberRole(project.id, u.id, 'reviewer');

    expect(await repo.roleOf(project.id, u.id)).toBe('reviewer');
    expect((await repo.listMembers(project.id)).filter((m) => m.userId === u.id).length).toBe(1);
  });

  it('外したら役割は無くなる', async () => {
    const { project } = await seedProject(repo);
    const u = await seedUser(repo, 'member2');
    await repo.setMemberRole(project.id, u.id, 'editor');
    await repo.removeMember(project.id, u.id);
    expect(await repo.roleOf(project.id, u.id)).toBeNull();
  });
});

describe('招待の引き換え', () => {
  it('アドレスは前後の空白を落として小文字で持つ', async () => {
    const { owner, project } = await seedProject(repo);
    await repo.invite(project.id, '  Guest@Example.Invalid  ', 'editor', owner.id);
    expect(await repo.listInvites(project.id)).toEqual([
      expect.objectContaining({ email: 'guest@example.invalid', role: 'editor' }),
    ]);
  });

  it('同じ相手を招き直したら役割だけ差し替わる', async () => {
    const { owner, project } = await seedProject(repo);
    await repo.invite(project.id, 'guest@example.invalid', 'viewer', owner.id);
    await repo.invite(project.id, 'guest@example.invalid', 'reviewer', owner.id);

    const invites = await repo.listInvites(project.id);
    expect(invites.length).toBe(1);
    expect(invites[0].role).toBe('reviewer');
  });

  it('ログイン時に、そのアドレス宛の招待が全部メンバーシップに変わる', async () => {
    const a = await seedProject(repo, 'a');
    const b = await seedProject(repo, 'b');
    await repo.invite(a.project.id, 'guest@example.invalid', 'editor', a.owner.id);
    await repo.invite(b.project.id, 'guest@example.invalid', 'viewer', b.owner.id);

    const guest = await seedUser(repo, 'guest', 'ゲスト', 'guest@example.invalid');
    // 大文字混じり・前後の空白で呼ばれても同じ招待に当たること
    expect(await repo.claimInvites(' Guest@Example.Invalid ', guest.id)).toBe(2);

    expect(await repo.roleOf(a.project.id, guest.id)).toBe('editor');
    expect(await repo.roleOf(b.project.id, guest.id)).toBe('viewer');
    // 引き換え済みの招待は残さない (二度目は 0 件)
    expect(await repo.listInvites(a.project.id)).toEqual([]);
    expect(await repo.claimInvites('guest@example.invalid', guest.id)).toBe(0);
  });

  it('既にメンバーなら招待で役割を下げない', async () => {
    const { owner, project } = await seedProject(repo);
    const u = await seedUser(repo, 'already', '既存', 'already@example.invalid');
    await repo.setMemberRole(project.id, u.id, 'reviewer');
    await repo.invite(project.id, 'already@example.invalid', 'viewer', owner.id);

    await repo.claimInvites('already@example.invalid', u.id);

    expect(await repo.roleOf(project.id, u.id)).toBe('reviewer');
  });

  it('取り消した招待は引き換えられない', async () => {
    const { owner, project } = await seedProject(repo);
    await repo.invite(project.id, 'guest@example.invalid', 'editor', owner.id);
    await repo.revokeInvite(project.id, ' Guest@Example.Invalid ');

    const guest = await seedUser(repo, 'guest2', 'ゲスト', 'guest@example.invalid');
    expect(await repo.claimInvites('guest@example.invalid', guest.id)).toBe(0);
    expect(await repo.roleOf(project.id, guest.id)).toBeNull();
  });
});
