/**
 * 校異の確認の「作業中」の札 (migrations/0023)。押さえたいのは 3 つ:
 *   1. 他の人の生きた札は、ふつうには奪えない (同じ頁に 2 人が入らない)
 *   2. 切れた札・自分の札・force なら取れる
 *   3. 「続きから始める」は他の人の札がある頁を飛ばし、自分の札の頁を先にする
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { parseFields } from '@/domain/fields';
import type { Repository } from '../types';
import type { FakeD1Database } from '../testing/d1-fake';
import {
  canvasUrl,
  createTestRepo,
  makeChars,
  seedCanvas,
  seedProject,
  seedUser,
  type SeededProject,
} from '../testing/harness';

let repo: Repository;
let db: FakeD1Database;
let s: SeededProject;
let c2: string;
let other: string;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  s = await seedProject(repo);
  c2 = await seedCanvas(repo, s.project.id, s.source.id, s.owner.id, canvasUrl('a', 1), {
    sortOrder: 1,
  });
  await repo.bulkInsertAnnotations(s.canvasId, makeChars(3), [], s.owner.id);
  await repo.bulkInsertAnnotations(c2, makeChars(3), [], s.owner.id);
  other = (await seedUser(repo, 'other', '他の人')).id;
});

describe('頁の札', () => {
  it('他の人の生きた札は奪えず、その札が返る', async () => {
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, other, false)).mine).toBe(true);
    const r = await repo.claimKouiPage(s.canvasId, s.project.id, s.owner.id, false);
    expect(r.mine).toBe(false);
    expect(r.holder).toMatchObject({ userId: other, name: '他の人' });
  });

  it('force なら奪える。自分の札は書き直せる', async () => {
    await repo.claimKouiPage(s.canvasId, s.project.id, other, false);
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, other, false)).mine).toBe(true);
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, s.owner.id, true)).mine).toBe(true);
  });

  it('切れた札は取れる', async () => {
    await repo.claimKouiPage(s.canvasId, s.project.id, other, false);
    await db.prepare("UPDATE koui_claims SET claimed_at = '2000-01-01T00:00:00Z'").run();
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, s.owner.id, false)).mine).toBe(true);
  });

  it('外せるのは自分の札だけ', async () => {
    await repo.claimKouiPage(s.canvasId, s.project.id, other, false);
    await repo.releaseKouiPage(s.canvasId, s.owner.id);
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, s.owner.id, false)).mine).toBe(false);
    await repo.releaseKouiPage(s.canvasId, other);
    expect((await repo.claimKouiPage(s.canvasId, s.project.id, s.owner.id, false)).mine).toBe(true);
  });
});

describe('続きから始める', () => {
  it('2 人が続けて押すと、別々の頁になる', async () => {
    const a = await repo.startNextKouiPage(s.project.id, other);
    const b = await repo.startNextKouiPage(s.project.id, s.owner.id);
    expect(a).toBe(s.canvasId);
    expect(b).toBe(c2);
  });

  it('自分の札の頁へ戻る。入口の行き先も同じ規則で、作業中の人が出る', async () => {
    await repo.claimKouiPage(c2, s.project.id, s.owner.id, false);
    expect(await repo.startNextKouiPage(s.project.id, s.owner.id)).toBe(c2);
    const p = await repo.kouiProgress(s.project.id, 30, other);
    expect(p.nextCanvasId).toBe(s.canvasId);
    expect(p.active.map((x) => x.userId)).toEqual([s.owner.id]);
  });

  it('空いている頁が無ければ null', async () => {
    await repo.claimKouiPage(s.canvasId, s.project.id, other, false);
    await repo.claimKouiPage(c2, s.project.id, other, false);
    expect(await repo.startNextKouiPage(s.project.id, s.owner.id)).toBeNull();
  });
});

describe('同じ帖の次の頁', () => {
  let c3: string;
  let c4: string;
  beforeEach(async () => {
    c3 = await seedCanvas(repo, s.project.id, s.source.id, s.owner.id, canvasUrl('a', 2), { sortOrder: 2 });
    c4 = await seedCanvas(repo, s.project.id, s.source.id, s.owner.id, canvasUrl('a', 3), { sortOrder: 3 });
    await repo.bulkInsertAnnotations(c3, makeChars(3), [], s.owner.id);
    await repo.bulkInsertAnnotations(c4, makeChars(3), [], s.owner.id);
  });

  it('すぐ隣が空いていれば隣。札を取る', async () => {
    const r = await repo.nextKouiPageInVolume(s.project.id, s.owner.id, s.canvasId, true);
    expect(r).toMatchObject({ canvasId: c2, skipped: null });
    expect((await repo.claimKouiPage(c2, s.project.id, other, false)).mine).toBe(false);
  });

  it('下見は札を取らない', async () => {
    await repo.nextKouiPageInVolume(s.project.id, s.owner.id, s.canvasId, false);
    expect((await repo.claimKouiPage(c2, s.project.id, other, false)).mine).toBe(true);
  });

  it('隣が作業中なら、その次の空いている頁と理由・作業者名を返す', async () => {
    await repo.claimKouiPage(c2, s.project.id, other, false);
    const r = await repo.nextKouiPageInVolume(s.project.id, s.owner.id, s.canvasId, true);
    expect(r).toMatchObject({ canvasId: c3, skipped: { canvasId: c2, reason: 'claimed', holderName: '他の人' } });
  });

  it('隣が確かめ済みなら飛ばす。自分の札の頁は空きとして数える', async () => {
    for (const ch of await repo.listChars(c2)) {
      await repo.updateChar(ch.id, { text: ch.text, provenance: 'fixed' }, s.owner.id);
    }
    await repo.claimKouiPage(c3, s.project.id, s.owner.id, false);
    const r = await repo.nextKouiPageInVolume(s.project.id, s.owner.id, s.canvasId, true);
    expect(r).toMatchObject({ canvasId: c3, skipped: { canvasId: c2, reason: 'done' } });
  });

  it('後ろに空きが無ければ null。他の帖へは行かない', async () => {
    await repo.claimKouiPage(c4, s.project.id, other, false);
    const r = await repo.nextKouiPageInVolume(s.project.id, s.owner.id, c3, true);
    expect(r).toMatchObject({ canvasId: null, skipped: { canvasId: c4, reason: 'claimed' } });
  });
});

describe('帖の画面', () => {
  it('頁ごとの行数・確かめた行・直した行・札を返す', async () => {
    const [ch] = await repo.listChars(c2);
    await repo.updateChar(ch.id, { text: '直した', provenance: 'fixed' }, s.owner.id);
    await repo.claimKouiPage(c2, s.project.id, other, false);
    const pages = await repo.kouiSourcePages(s.source.id);
    expect(pages.map((p) => p.canvasId)).toEqual([s.canvasId, c2]);
    expect(pages[0]).toMatchObject({ rows: 3, checked: 0, changed: 0, claim: null });
    expect(pages[1]).toMatchObject({ rows: 3, checked: 1, changed: 1, status: 'in_progress' });
    expect(pages[1].claim).toMatchObject({ userId: other, name: '他の人' });
  });

  it('帖を指定すると、その帖の中だけで続きを選ぶ', async () => {
    const other帖 = await repo.createSource({ projectId: s.project.id, title: '別の帖' });
    const c3 = await seedCanvas(repo, s.project.id, other帖.id, s.owner.id, canvasUrl('b', 1));
    await repo.bulkInsertAnnotations(c3, makeChars(2), [], s.owner.id);
    expect(await repo.startNextKouiPage(s.project.id, other, other帖.id)).toBe(c3);
    // その帖に空きが無ければ null (他の帖へは行かない)
    expect(await repo.startNextKouiPage(s.project.id, s.owner.id, other帖.id)).toBe(null);
  });
});

/**
 * 進み具合を前もって数える (migrations/0030)。入口を開いたときに字の表を読まずに、
 * 今までと同じ数が出ることを押さえる。
 */
describe('前もって数えた進み具合', () => {
  const firstChar = async (canvasId: string) => (await repo.listChars(canvasId))[0];

  beforeEach(async () => {
    await repo.updateProject(s.project.id, { workflow: 'koui' });
  });

  it('確かめる・直すたびに、帖・日・人の数が動く', async () => {
    const [a, b] = await repo.listChars(s.canvasId);
    await repo.updateChar(a.id, { provenance: 'fixed' }, s.owner.id);
    await repo.updateChar(b.id, { text: '直した', provenance: 'fixed' }, other);
    const p = await repo.kouiProgress(s.project.id, 30, s.owner.id);
    expect(p.sources[0]).toMatchObject({ rows: 6, checked: 2, changed: 1 });
    expect(p.daily.reduce((n, d) => n + d.checked, 0)).toBe(2);
    const byUser = Object.fromEntries(p.workers.map((w) => [w.userId, w]));
    expect(byUser[s.owner.id]).toMatchObject({ checked: 1, changed: 0 });
    expect(byUser[other]).toMatchObject({ checked: 1, changed: 1, name: '他の人' });
  });

  it('他の人が直し直すと、前の人の分はその人へ移る (今までと同じ数え方)', async () => {
    const ch = await firstChar(s.canvasId);
    await repo.updateChar(ch.id, { provenance: 'fixed' }, s.owner.id);
    await repo.updateChar(ch.id, { text: '別', provenance: 'fixed' }, other);
    const p = await repo.kouiProgress(s.project.id, 30, s.owner.id);
    expect(p.workers.map((w) => w.userId)).toEqual([other]);
    expect(p.sources[0]).toMatchObject({ checked: 1, changed: 1 });
  });

  it('項目 (attrs) だけを書いても、確かめた行は確かめた人の分のまま', async () => {
    const ch = await firstChar(s.canvasId);
    await repo.updateChar(ch.id, { provenance: 'fixed' }, s.owner.id);
    const defs = parseFields({ char: [{ label: '位置', type: 'text' }] }).char;
    await repo.updateCharAttrs(s.canvasId, [ch.id], { 位置: '1,2,3,4' }, defs, other);
    const p = await repo.kouiProgress(s.project.id, 30, s.owner.id);
    expect(p.workers.map((w) => w.userId)).toEqual([s.owner.id]);
    // 字の表から数え直しても同じ (koui_tally を作り直したときに付け替わらない)
    const direct = await db
      .prepare(`SELECT updated_by AS u FROM chars WHERE id = ?`)
      .bind(ch.id)
      .first<{ u: string }>();
    expect(direct!.u).toBe(s.owner.id);
  });

  it('消した字・元に戻した字は数えから外れる', async () => {
    const [a, b] = await repo.listChars(s.canvasId);
    await repo.updateChar(a.id, { provenance: 'fixed' }, s.owner.id);
    await repo.updateChar(b.id, { provenance: 'fixed' }, s.owner.id);
    await repo.deleteChar(a.id);
    await repo.updateChar(b.id, { provenance: 'imported' }, s.owner.id);
    const p = await repo.kouiProgress(s.project.id, 30, s.owner.id);
    expect(p.sources[0]).toMatchObject({ rows: 5, checked: 0 });
    expect(p.workers).toEqual([]);
    expect(p.daily).toEqual([]);
  });

  it('全部確かめたコマは「続きから始める」に出ない', async () => {
    for (const ch of await repo.listChars(s.canvasId)) {
      await repo.updateChar(ch.id, { provenance: 'fixed' }, s.owner.id);
    }
    expect((await repo.kouiProgress(s.project.id, 30, other)).nextCanvasId).toBe(c2);
  });

  it('後から校異に切り替えると、それまでの分を数え入れる', async () => {
    await repo.updateProject(s.project.id, { workflow: null });
    const ch = await firstChar(c2);
    await repo.updateChar(ch.id, { text: '直した', provenance: 'fixed' }, other);
    // 校異でない間は日 × 人の表に書かない
    expect((await repo.kouiProgress(s.project.id, 30, other)).workers).toEqual([]);
    await repo.updateProject(s.project.id, { workflow: 'koui' });
    const p = await repo.kouiProgress(s.project.id, 30, other);
    expect(p.workers).toMatchObject([{ userId: other, checked: 1, changed: 1 }]);
  });

  it('機械の処理で text が変わった行 (shown_text) は、見せた読みのまま確かめても「直した」に数えない', async () => {
    const [a, b, c] = await repo.listChars(s.canvasId);
    // 取り込み時の読み auto_text = 'A'、機械の処理の後 text = shown_text = 'B' (一括処理済みの行)
    const bulk = async (id: string) => {
      await db.prepare("UPDATE chars SET auto_text = 'A', text = 'B', shown_text = 'B' WHERE id = ?").bind(id).run();
    };
    await bulk(a.id);
    await bulk(b.id);
    await bulk(c.id);
    await repo.updateChar(a.id, { text: 'B', provenance: 'fixed' }, s.owner.id); // そのまま確かめた
    await repo.updateChar(b.id, { text: 'A', provenance: 'fixed' }, s.owner.id); // 取り込み時の読みへ戻した
    await repo.updateChar(c.id, { text: 'C', provenance: 'fixed' }, s.owner.id); // 別の読みへ直した
    const p = await repo.kouiProgress(s.project.id, 30, s.owner.id);
    expect(p.sources[0]).toMatchObject({ checked: 3, changed: 2 });
    // auto_text は動かない
    expect((await repo.findChar(a.id))?.autoText).toBe('A');
  });

  it('shownText だけを渡しても、読みも出所も動かない', async () => {
    const [a] = await repo.listChars(s.canvasId);
    const before = await repo.findChar(a.id);
    const after = await repo.updateChar(a.id, { shownText: 'X', provenance: before!.provenance }, s.owner.id);
    expect(after).toMatchObject({ shownText: 'X', text: before!.text, provenance: before!.provenance });
    expect((await repo.updateChar(a.id, { shownText: null, provenance: before!.provenance }, s.owner.id))?.shownText).toBeNull();
  });

  it('字の表から数え直した値と一致する', async () => {
    const chars = [...(await repo.listChars(s.canvasId)), ...(await repo.listChars(c2))];
    await repo.updateChar(chars[0].id, { provenance: 'fixed' }, s.owner.id);
    await repo.updateChar(chars[3].id, { text: '直', provenance: 'fixed' }, other);
    await repo.updateChar(chars[4].id, { provenance: 'rejected' }, other);
    const direct = await db
      .prepare(
        `SELECT updated_by AS u, COUNT(*) AS n,
                SUM(text <> COALESCE(shown_text, auto_text, text) OR provenance = 'rejected') AS c
           FROM chars WHERE project_id = ? AND provenance IN ('fixed', 'rejected')
          GROUP BY updated_by ORDER BY updated_by`,
      )
      .bind(s.project.id)
      .all<{ u: string; n: number; c: number }>();
    const p = await repo.kouiProgress(s.project.id, 30, other);
    const got = p.workers
      .map((w) => ({ u: w.userId, n: w.checked, c: w.changed }))
      .sort((x, y) => x.u.localeCompare(y.u));
    expect(got).toEqual(direct.results);
  });
});
