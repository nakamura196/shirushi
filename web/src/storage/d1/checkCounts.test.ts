/**
 * 枠の点検の件数 (countChecks)。
 *
 * 承認は画像 1 枚ごとの印なので、枠を 1 つずつ確かめた進み具合は別に数える (2026-09-28)。
 * 確認済みと却下を「人が見た」として数え、分母は却下も含むすべての枠。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Project, Repository, User } from '../types';
import { canvasUrl, createTestRepo, seedCanvas, seedProject } from '../testing/harness';

let repo: Repository;
let owner: User;
let project: Project;
let sourceA: string;
let canvasA: string;

beforeEach(async () => {
  repo = createTestRepo().repo;
  const seeded = await seedProject(repo);
  owner = seeded.owner;
  project = seeded.project;
  sourceA = seeded.source.id;
  canvasA = seeded.canvasId;
});

const box = (i: number): [number, number, number, number] => [10 * i, 10, 10 * i + 5, 20];

describe('countChecks（人が確かめた枠の数）', () => {
  it('史料ごとと全体で、確認済み・却下・すべての枠を数える', async () => {
    await repo.addKao(canvasA, { b: box(1), person: '柱', provenance: 'fixed' }, owner.id);
    await repo.addKao(canvasA, { b: box(2), person: '柱', provenance: 'imported' }, owner.id);
    await repo.addKao(canvasA, { b: box(3), person: '柱', provenance: 'auto' }, owner.id);
    await repo.addKao(canvasA, { b: box(4), person: '柱', provenance: 'rejected', note: '重複' }, owner.id);

    const b = await repo.createSource({ projectId: project.id, title: '史料 B' });
    const canvasB = await seedCanvas(repo, project.id, b.id, owner.id, canvasUrl('b', 1));
    await repo.addKao(canvasB, { b: box(1), person: 'ドーム', provenance: 'fixed' }, owner.id);

    const { bySource, project: all } = await repo.countChecks(project.id);
    expect(bySource[sourceA]).toEqual({ total: 4, fixed: 1, rejected: 1 });
    expect(bySource[b.id]).toEqual({ total: 1, fixed: 1, rejected: 0 });
    expect(all).toEqual({ total: 5, fixed: 2, rejected: 1 });
  });

  it('文字の枠も数える', async () => {
    await repo.addChar(canvasA, { b: box(1), text: '文', provenance: 'fixed' }, owner.id);
    await repo.addChar(canvasA, { b: box(2), text: '文', provenance: 'auto' }, owner.id);
    const { project: all } = await repo.countChecks(project.id);
    expect(all).toEqual({ total: 2, fixed: 1, rejected: 0 });
  });

  it('枠の無い史料は結果に出さず、他のプロジェクトの枠は混ざらない', async () => {
    const other = await seedProject(repo, 'zz');
    await repo.addKao(other.canvasId, { b: box(1), person: '柱', provenance: 'fixed' }, other.owner.id);
    const { bySource, project: all } = await repo.countChecks(project.id);
    expect(bySource).toEqual({});
    expect(all).toEqual({ total: 0, fixed: 0, rejected: 0 });
  });
});
