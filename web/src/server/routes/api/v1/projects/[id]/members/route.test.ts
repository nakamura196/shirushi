/**
 * DELETE /projects/{id}/members — leaving a project.
 *
 * Owners can add people without their consent (invites are claimed at the next sign-in, and
 * an owner can set a role for any user id). So any member must be able to remove themselves,
 * and only themselves.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { DELETE } from './route';

let t: RouteTest;
let alice: User;
let bob: User;

beforeEach(async () => {
  t = await createRouteTest();
  alice = await seedUser(t.repo, 'alice', 'Alice');
  bob = await seedUser(t.repo, 'bob', 'Bob');
  await t.repo.setMemberRole(t.project.id, alice.id, 'editor');
  await t.repo.setMemberRole(t.project.id, bob.id, 'viewer');
});

const del = (userId: string) =>
  callJson(DELETE, { method: 'DELETE', params: { id: t.project.id }, query: { userId } });

describe('DELETE /projects/{id}/members — leaving', () => {
  it('a member can remove themselves', async () => {
    t.as(alice);
    const r = await del(alice.id);
    expect(r.status).toBe(200);
    expect(await t.repo.roleOf(t.project.id, alice.id)).toBeNull();
  });

  it('a member cannot remove someone else', async () => {
    t.as(alice);
    const r = await del(bob.id);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(await t.repo.roleOf(t.project.id, bob.id)).toBe('viewer');
  });

  it('the project owner cannot leave without handing over', async () => {
    t.as(t.owner);
    const r = await del(t.owner.id);
    expect(r.status).toBe(400);
    expect(await t.repo.roleOf(t.project.id, t.owner.id)).toBe('owner');
  });

  it('the owner can still remove other members', async () => {
    t.as(t.owner);
    const r = await del(bob.id);
    expect(r.status).toBe(200);
    expect(await t.repo.roleOf(t.project.id, bob.id)).toBeNull();
  });
});
