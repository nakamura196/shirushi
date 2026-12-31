/**
 * canvas_views (migration 0041): rows go away with the canvas, the source and the project.
 * Reads the table itself: listCanvasViews joins canvases, so it would hide rows left behind.
 * Foreign keys are off, so that the explicit DELETEs are what is tested, not ON DELETE CASCADE.
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { canvasUrl, createTestRepo, seedCanvas, seedProject, type SeededProject, type TestRepo } from '../testing/harness';

let t: TestRepo;
let s: SeededProject;
let otherSourceCanvas: string;

const left = async () =>
  ((await t.db.prepare('SELECT canvas_id FROM canvas_views').all()).results as { canvas_id: string }[]).map(
    (r) => r.canvas_id,
  );

beforeEach(async () => {
  t = createTestRepo();
  s = await seedProject(t.repo);
  const other = await t.repo.createSource({ projectId: s.project.id, title: 'B' });
  otherSourceCanvas = await seedCanvas(t.repo, s.project.id, other.id, s.owner.id, canvasUrl('a', 1));
  await t.repo.recordCanvasView(s.project.id, s.canvasId, s.owner.id);
  await t.repo.recordCanvasView(s.project.id, otherSourceCanvas, s.owner.id);
  t.db.sqlite.exec('PRAGMA foreign_keys = OFF');
  expect(await left()).toHaveLength(2);
});

describe('canvas_views on delete', () => {
  it('canvas: only its own rows', async () => {
    await t.repo.deleteCanvas(s.canvasId);
    expect(await left()).toEqual([otherSourceCanvas]);
  });

  it('source: only the rows of its canvases', async () => {
    await t.repo.deleteSource(s.source.id);
    expect(await left()).toEqual([otherSourceCanvas]);
  });

  it('project: all rows', async () => {
    await t.repo.deleteProject(s.project.id);
    expect(await left()).toEqual([]);
  });
});
