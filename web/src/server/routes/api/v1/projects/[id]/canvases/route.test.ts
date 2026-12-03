/**
 * POST /projects/{id}/canvases: canvas identity must not leak across projects or sources.
 *
 * Canvas ids used to be sha256(iiifCanvasId || imageUrl)[:20], i.e. global. That broke two things:
 *   1. two projects registering the same public manifest: the second got HTTP 500
 *      ("canvas belongs to another project", an intentional guard in storage);
 *   2. the same manifest added twice to one project as two sources: the canvases were silently
 *      moved from source 1 to source 2, leaving source 1 empty.
 * New canvases get random ids; idempotency is "one canvas per (source, key)" where
 * key = iiifCanvasId if present, else imageUrl.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import type { User } from '@/storage/types';
import { POST } from './route';

const withIiif = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    imageUrl: `https://x.org/iiif/img/${i}/full/full/0/default.jpg`,
    iiifCanvasId: `https://x.org/iiif/shared/canvas/${i}`,
    label: String(i + 1),
    width: 1000,
    height: 1500,
  }));

const imageOnly = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    imageUrl: `https://x.org/plain/${i}.jpg`,
    label: String(i + 1),
    width: 1000,
    height: 1500,
  }));

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function register(projectId: string, sourceId: string, canvases: unknown[]) {
  return callJson(POST, { method: 'POST', params: { id: projectId }, body: { sourceId, canvases } });
}

async function newSource(user: User, title = 'S') {
  const project = await t.repo.createProject(user.id, `P ${title}`, '');
  const source = await t.repo.createSource({ projectId: project.id, title });
  return { project, source };
}

describe('POST /projects/{id}/canvases', () => {
  it('lets two projects register the same manifest, each with its own canvases', async () => {
    const a = await seedUser(t.repo, 'u-a');
    const b = await seedUser(t.repo, 'u-b');
    const pa = await newSource(a, 'a');
    const pb = await newSource(b, 'b');

    t.as(a);
    const first = await register(pa.project.id, pa.source.id, withIiif(3));
    expect(first.status).toBe(201);

    t.as(b);
    const second = await register(pb.project.id, pb.source.id, withIiif(3));
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ created: 3, updated: 0 });

    const aIds = first.body.ids as string[];
    const bIds = second.body.ids as string[];
    expect(bIds.some((id) => aIds.includes(id))).toBe(false);

    const aCanvases = await t.repo.listCanvases(pa.source.id);
    expect(aCanvases.map((c) => c.id).sort()).toEqual([...aIds].sort());
    expect(aCanvases.every((c) => c.projectId === pa.project.id)).toBe(true);
    const bCanvases = await t.repo.listCanvases(pb.source.id);
    expect(bCanvases.map((c) => c.id).sort()).toEqual([...bIds].sort());
    expect(bCanvases.every((c) => c.projectId === pb.project.id)).toBe(true);
  });

  it('keeps both sources intact when one project adds the same manifest twice', async () => {
    const s1 = t.source;
    const s2 = await t.repo.createSource({ projectId: t.project.id, title: 'again' });

    const r1 = await register(t.project.id, s1.id, withIiif(3));
    const r2 = await register(t.project.id, s2.id, withIiif(3));
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body).toMatchObject({ created: 3, updated: 0 });

    // (the seeded source also holds one canvas of its own, so count only the registered ones)
    const ids1 = (await t.repo.listCanvases(s1.id)).filter((c) => c.iiifCanvasId).map((c) => c.id);
    const ids2 = (await t.repo.listCanvases(s2.id)).map((c) => c.id);
    expect(ids1.length).toBe(3);
    expect(ids2.length).toBe(3);
    expect(ids1.some((id) => ids2.includes(id))).toBe(false);
  });

  it('is idempotent within a source: re-posting updates and keeps the ids', async () => {
    const { project, source } = await newSource(t.owner, 'idem');
    const once = await register(project.id, source.id, withIiif(3));
    const again = await register(project.id, source.id, withIiif(3));
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ created: 0, updated: 3, ids: once.body.ids });
    expect((await t.repo.listCanvases(source.id)).length).toBe(3);
  });

  it('de-duplicates image-only canvases (no iiifCanvasId) per source', async () => {
    const { project, source } = await newSource(t.owner, 'plain');
    const once = await register(project.id, source.id, imageOnly(3));
    expect(once.body).toMatchObject({ created: 3, updated: 0 });
    const again = await register(project.id, source.id, imageOnly(3));
    expect(again.body).toMatchObject({ created: 0, updated: 3, ids: once.body.ids });
    expect((await t.repo.listCanvases(source.id)).length).toBe(3);
  });

  it('finds an existing canvas that has an old 20-hex id and updates it', async () => {
    const { project, source } = await newSource(t.owner, 'legacy');
    const [item] = withIiif(1);
    const legacyId = 'a1b2c3d4e5f6a7b8c9d0';
    await t.repo.upsertCanvas(
      project.id,
      { id: legacyId, sourceId: source.id, label: 'old', sortOrder: 0, imageUrl: item.imageUrl, iiifCanvasId: item.iiifCanvasId, width: 1000, height: 1500 },
      t.owner.id,
    );

    const res = await register(project.id, source.id, [{ ...item, label: 'new' }]);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: 0, updated: 1, ids: [legacyId] });
    const list = await t.repo.listCanvases(source.id);
    expect(list.length).toBe(1);
    expect(list[0].label).toBe('new');
  });
});
