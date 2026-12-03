/**
 * Personal projects, collection projects and sources by URL (migration 0033).
 * Points: one per user and idempotent (also under a lost race), private, owner row exists,
 * collection projects are per (user, collection), sources are de-duplicated by URL and
 * a second call writes nothing new.
 */

import { describe, expect, it } from 'vitest';

import { createTestRepo, seedUser } from '../testing/harness';

describe('getOrCreatePersonalProject', () => {
  it('creates a private project once per user and returns the same one afterwards', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const p1 = await repo.getOrCreatePersonalProject(u.id);
    const p2 = await repo.getOrCreatePersonalProject(u.id, 'other title');
    expect(p2.id).toBe(p1.id);
    expect(p1).toMatchObject({ ownerId: u.id, visibility: 'private', personalOf: u.id, collectionUrl: null });
    expect(await repo.roleOf(p1.id, u.id)).toBe('owner');
  });

  it('gives each user their own, and does not show up as another user’s', async () => {
    const { repo } = createTestRepo();
    const a = await seedUser(repo, 'a');
    const b = await seedUser(repo, 'b');
    const pa = await repo.getOrCreatePersonalProject(a.id);
    const pb = await repo.getOrCreatePersonalProject(b.id);
    expect(pa.id).not.toBe(pb.id);
    expect((await repo.listProjectsForUser(a.id)).map((p) => p.id)).toEqual([pa.id]);
  });

  it('survives concurrent first calls (one project, no error)', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const ps = await Promise.all([1, 2, 3].map(() => repo.getOrCreatePersonalProject(u.id)));
    expect(new Set(ps.map((p) => p.id)).size).toBe(1);
    expect((await repo.listProjectsForUser(u.id)).length).toBe(1);
  });

  it('does not touch ordinary projects', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const normal = await repo.createProject(u.id, 'normal', '');
    expect(normal.personalOf).toBeNull();
    const personal = await repo.getOrCreatePersonalProject(u.id);
    expect(personal.id).not.toBe(normal.id);
  });
});

describe('getOrCreateCollectionProject', () => {
  it('is one project per (user, collection), titled on creation', async () => {
    const { repo } = createTestRepo();
    const a = await seedUser(repo, 'a');
    const b = await seedUser(repo, 'b');
    const url = 'https://x.org/c.json';
    const p1 = await repo.getOrCreateCollectionProject(a.id, url, 'Coll');
    const p2 = await repo.getOrCreateCollectionProject(a.id, url, 'renamed');
    const p3 = await repo.getOrCreateCollectionProject(a.id, 'https://x.org/d.json', 'Other');
    const pb = await repo.getOrCreateCollectionProject(b.id, url, 'Coll');
    expect(p2.id).toBe(p1.id);
    expect(p1).toMatchObject({ title: 'Coll', visibility: 'private', collectionUrl: url, personalOf: null });
    expect(new Set([p1.id, p3.id, pb.id]).size).toBe(3);
  });
});

describe('ensureSourcesByUrl', () => {
  it('creates iiif sources in order, de-duplicates by URL and is idempotent', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const p = await repo.getOrCreatePersonalProject(u.id);
    const items = [
      { url: 'https://x.org/1.json', title: 'one' },
      { url: 'https://x.org/2.json', title: 'two' },
      { url: 'https://x.org/1.json', title: 'one again' },
    ];
    const first = await repo.ensureSourcesByUrl(p.id, items);
    expect(first.map((s) => s.title)).toEqual(['one', 'two', 'one']);
    expect(first[0]).toMatchObject({ sourceType: 'iiif', sourceUrl: 'https://x.org/1.json', nCanvases: 0 });
    expect(first[0].sortOrder).toBeLessThan(first[1].sortOrder);

    const again = await repo.ensureSourcesByUrl(p.id, [...items, { url: 'https://x.org/3.json', title: 'three' }]);
    expect(again.slice(0, 3).map((s) => s.id)).toEqual(first.map((s) => s.id));
    expect((await repo.listSources(p.id)).length).toBe(3);
  });

  it('writes nothing when every source exists', async () => {
    const { repo, db } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const p = await repo.getOrCreatePersonalProject(u.id);
    const items = [{ url: 'https://x.org/1.json', title: 'one' }];
    await repo.ensureSourcesByUrl(p.id, items);
    const spy: string[] = [];
    const orig = db.batch.bind(db);
    db.batch = ((stmts: unknown[]) => (spy.push('batch'), orig(stmts as never))) as typeof db.batch;
    await repo.ensureSourcesByUrl(p.id, items);
    expect(spy).toEqual([]);
  });

  it('handles more sources than one batch', async () => {
    const { repo } = createTestRepo();
    const u = await seedUser(repo, 'a');
    const p = await repo.getOrCreatePersonalProject(u.id);
    const items = Array.from({ length: 120 }, (_, i) => ({ url: `https://x.org/${i}.json`, title: `t${i}` }));
    const got = await repo.ensureSourcesByUrl(p.id, items);
    expect(got).toHaveLength(120);
    expect(new Set(got.map((s) => s.sortOrder)).size).toBe(120);
  });
});
