/**
 * GET /api/ui/session: who is signed in, for the header and the login page (lib/views/session.ts).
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

import { anonymous, callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { GET } from './route';

let t: RouteTest;
beforeEach(async () => {
  t = await createRouteTest();
});

describe('GET /api/ui/session', () => {
  it('anonymous: 200 with user null and no unread', async () => {
    anonymous();
    const { status, body } = await callJson(GET);
    expect(status).toBe(200);
    expect(body.user).toBeNull();
    expect(body.unread).toBe(0);
    expect(typeof body.emailLoginEnabled).toBe('boolean');
  });

  it('signed in: the minimal user fields and the unread total', async () => {
    const { status, body } = await callJson(GET);
    expect(status).toBe(200);
    expect(body.user).toEqual({
      id: t.owner.id,
      name: t.owner.name,
      email: t.owner.email,
      picture: t.owner.picture,
      isAdmin: t.owner.isAdmin,
    });
    expect(body.unread).toBe(0);
    expect(body.user).not.toHaveProperty('googleSub');
    expect(body.user).not.toHaveProperty('sessionVersion');
  });
});
