/**
 * Levels of the koui cheer-buddy (migrations/0031, domain/koui-level.ts).
 * Pinned here: the high-water mark never goes down, levels come from the thresholds, hidden users
 * and non-members are not listed, and a save that raises nothing does not write.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { KOUI_LEVEL_THRESHOLDS, levelCaseSql, levelOf, nextThreshold } from '@/domain/koui-level';
import type { Repository } from '../types';
import type { FakeD1Database } from '../testing/d1-fake';
import { createTestRepo, makeChars, seedCanvas, canvasUrl, seedProject, seedUser, type SeededProject } from '../testing/harness';

let repo: Repository;
let db: FakeD1Database;
let s: SeededProject;
let other: string;

const levelRow = (userId: string) =>
  db.prepare('SELECT * FROM koui_level WHERE project_id = ? AND user_id = ?').bind(s.project.id, userId).first<any>();

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  s = await seedProject(repo);
  await repo.updateProject(s.project.id, { workflow: 'koui' });
  await repo.bulkInsertAnnotations(s.canvasId, makeChars(4), [], s.owner.id);
  other = (await seedUser(repo, 'other', '他の人')).id;
  await repo.setMemberRole(s.project.id, other, 'editor');
});

const check = async (userId: string, n: number, canvasId = s.canvasId) => {
  const chars = await repo.listChars(canvasId);
  for (const c of chars.slice(0, n)) await repo.updateChar(c.id, { provenance: 'fixed' }, userId);
};

describe('thresholds', () => {
  it('levelOf follows the constant, and the SQL CASE agrees with it', async () => {
    expect(levelOf(0)).toBe(1);
    expect(levelOf(99)).toBe(1);
    expect(levelOf(100)).toBe(2);
    expect(levelOf(9999)).toBe(5);
    expect(levelOf(10000)).toBe(6);
    expect(nextThreshold(6)).toBeNull();
    expect(nextThreshold(1)).toBe(100);
    for (const n of [0, 99, 100, 499, 500, 1999, 2000, 4999, 5000, 9999, 10000, 50000]) {
      const r = await db.prepare(`SELECT ${levelCaseSql('?1')} AS lv`).bind(n).first<any>();
      expect(r.lv).toBe(levelOf(n));
    }
    expect(KOUI_LEVEL_THRESHOLDS[0]).toBe(0);
  });

  it('the stored level wins when the thresholds were raised later', async () => {
    await check(s.owner.id, 2);
    await db.prepare('UPDATE koui_level SET best_checked = 120, best_level = 4').run();
    // 120 rows is level 2 by the thresholds, but level 4 was already reached.
    expect((await repo.kouiMyLevel(s.project.id, s.owner.id)).level).toBe(4);
  });
});

describe('high-water mark', () => {
  it('follows my checked rows', async () => {
    expect(await repo.kouiMyLevel(s.project.id, s.owner.id)).toMatchObject({ bestChecked: 0, level: 1, hidden: false });
    await check(s.owner.id, 3);
    expect(await repo.kouiMyLevel(s.project.id, s.owner.id)).toMatchObject({ bestChecked: 3, level: 1 });
  });

  it('never goes down when another user re-edits my rows', async () => {
    await check(s.owner.id, 4);
    expect((await repo.kouiMyLevel(s.project.id, s.owner.id)).bestChecked).toBe(4);
    await check(other, 3); // the last updater takes the rows over
    const tally = await db
      .prepare("SELECT SUM(checked) AS n FROM koui_tally WHERE user_id = ?")
      .bind(s.owner.id)
      .first<any>();
    expect(tally.n).toBe(1);
    expect((await repo.kouiMyLevel(s.project.id, s.owner.id)).bestChecked).toBe(4);
    expect((await repo.kouiMyLevel(s.project.id, other)).bestChecked).toBe(3);
  });

  it('is not lowered by deleting a page', async () => {
    const c2 = await seedCanvas(repo, s.project.id, s.source.id, s.owner.id, canvasUrl('a', 1), { sortOrder: 1 });
    await repo.bulkInsertAnnotations(c2, makeChars(2), [], s.owner.id);
    await check(s.owner.id, 2, c2);
    await check(s.owner.id, 2);
    await repo.deleteCanvas(c2);
    expect((await repo.kouiMyLevel(s.project.id, s.owner.id)).bestChecked).toBe(4);
  });

  it('a save that raises nothing does not write the row', async () => {
    await check(s.owner.id, 2);
    await db.prepare("UPDATE koui_level SET updated_at = '2000-01-01T00:00:00Z'").run();
    const [c] = await repo.listChars(s.canvasId);
    await repo.updateChar(c.id, { text: '別の字', provenance: 'fixed' }, s.owner.id); // same count
    expect((await levelRow(s.owner.id)).updated_at).toBe('2000-01-01T00:00:00Z');
    await check(s.owner.id, 3); // one more row: written
    expect((await levelRow(s.owner.id)).updated_at).not.toBe('2000-01-01T00:00:00Z');
  });

  it('is removed with the project', async () => {
    await check(s.owner.id, 1);
    await repo.deleteProject(s.project.id);
    expect(await levelRow(s.owner.id)).toBeNull();
  });
});

describe('members for the project page', () => {
  it('lists members who worked, ordered by name, with the stage and no counts', async () => {
    await check(other, 1);
    await check(s.owner.id, 2);
    const list = await repo.kouiBuddyMembers(s.project.id);
    expect(list.map((m) => m.name)).toEqual(['他の人', '所有者'].sort());
    expect(list[0]).toMatchObject({ stage: 1, character: null });
    expect(Object.keys(list[0])).not.toContain('bestChecked');
  });

  it('leaves out hidden users, non-members and users who have not worked', async () => {
    await check(other, 1);
    await check(s.owner.id, 2);
    await repo.setKouiBuddy(s.project.id, other, { hidden: true });
    expect((await repo.kouiBuddyMembers(s.project.id)).map((m) => m.userId)).toEqual([s.owner.id]);
    await repo.setKouiBuddy(s.project.id, other, { hidden: false });
    await repo.removeMember(s.project.id, other);
    expect((await repo.kouiBuddyMembers(s.project.id)).map((m) => m.userId)).toEqual([s.owner.id]);
    // settings alone (nothing checked yet) do not put a user on the page
    const third = (await seedUser(repo, 'third', '三人目')).id;
    await repo.setMemberRole(s.project.id, third, 'editor');
    await repo.setKouiBuddy(s.project.id, third, { character: 'shu' });
    expect((await repo.kouiBuddyMembers(s.project.id)).map((m) => m.userId)).toEqual([s.owner.id]);
  });

  it('settings: only the given fields change; character null clears it', async () => {
    await repo.setKouiBuddy(s.project.id, s.owner.id, { character: 'fude' });
    await repo.setKouiBuddy(s.project.id, s.owner.id, { hidden: true });
    expect(await repo.kouiMyLevel(s.project.id, s.owner.id)).toMatchObject({ hidden: true, character: 'fude' });
    await repo.setKouiBuddy(s.project.id, s.owner.id, { character: null });
    expect(await repo.kouiMyLevel(s.project.id, s.owner.id)).toMatchObject({ hidden: true, character: null });
    // settings survive later work
    await check(s.owner.id, 1);
    expect(await repo.kouiMyLevel(s.project.id, s.owner.id)).toMatchObject({ hidden: true, bestChecked: 1 });
  });
});

describe('switching a project to koui', () => {
  it('backfills levels from the existing checked rows', async () => {
    await repo.updateProject(s.project.id, { workflow: null });
    await check(s.owner.id, 3);
    expect(await levelRow(s.owner.id)).toBeNull();
    await repo.updateProject(s.project.id, { workflow: 'koui' });
    expect((await repo.kouiMyLevel(s.project.id, s.owner.id)).bestChecked).toBe(3);
  });
});
