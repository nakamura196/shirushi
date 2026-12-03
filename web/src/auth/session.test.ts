/**
 * Cookie の期限と、ログアウトによる無効化のテスト。
 *
 * ここで守りたいのは「ブラウザから消えたかどうか」ではなく、
 * **値を写し取られた Cookie がサーバーで通らなくなるか** である。
 * そのため Cookie の値を控えておき、ログアウト後に同じ値を送り直して確かめる。
 */

import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setRequestContextProvider } from '@/server/request-context';

// Cookie は、本番の Hono と同じ受け渡し (server/request-context.ts) で渡す。Next の差し替えは要らない。
const jar = new Map<string, string>();
const cookieJar = {
  get: (name: string) => jar.get(name),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (name: string) => void jar.delete(name),
};
setRequestContextProvider(async () => ({ env: process.env, cookies: async () => cookieJar }));

// login.ts がログイン画面のパスのために読むだけ。Next の外では読み込めないので差し替える。
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['ja', 'en'], defaultLocale: 'ja' } }));

const state: { repo: Repository | null } = { repo: null };
vi.mock('@/storage', () => ({ getRepository: async () => state.repo }));

import { createTestRepo, seedUser } from '@/storage/testing/harness';
import type { Repository, User } from '@/storage/types';

import { currentUser, logout } from './index';
import { completeLogin } from './login';
import { readSession } from './session';

const COOKIE = 'shiryo_session';
const DAY = 24 * 60 * 60 * 1000;

/** 実装を通さずに Cookie を作る。古い形の Cookie や、改ざんの再現に使う。 */
function forge(payload: object): string {
  const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
  const p = b64url(JSON.stringify(payload));
  const secret = 'kuzushiji-dev-insecure-session-secret';
  return `${p}.${b64url(createHmac('sha256', secret).update(p).digest())}`;
}

let repo: Repository;
let user: User;

beforeEach(async () => {
  vi.stubEnv('SHIRYO_SESSION_SECRET', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  jar.clear();
  repo = createTestRepo().repo;
  state.repo = repo;
  user = await seedUser(repo, 'alice');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ログアウト', () => {
  it('ログイン中は本人として通る', async () => {
    await completeLogin(repo, user);
    expect((await currentUser())?.id).toBe(user.id);
  });

  it('ログアウトするとブラウザから消える', async () => {
    await completeLogin(repo, user);
    await logout();
    expect(jar.has(COOKIE)).toBe(false);
    expect(await currentUser()).toBeNull();
  });

  it('写し取った Cookie は、ログアウトのあとは通らない', async () => {
    await completeLogin(repo, user);
    const stolen = jar.get(COOKIE)!;
    await logout();
    jar.set(COOKIE, stolen);
    expect(await currentUser()).toBeNull();
  });

  it('別の端末の Cookie も一緒に無効になる', async () => {
    await completeLogin(repo, user);
    const otherDevice = jar.get(COOKIE)!;
    await completeLogin(repo, user);
    await logout();
    jar.set(COOKIE, otherDevice);
    expect(await currentUser()).toBeNull();
  });

  it('ログアウトのあと、ログインし直せば入れる', async () => {
    await completeLogin(repo, user);
    await logout();
    await completeLogin(repo, (await repo.findUser(user.id))!);
    expect((await currentUser())?.id).toBe(user.id);
  });

  it('無効になった Cookie では、本人をログアウトさせられない', async () => {
    await completeLogin(repo, user);
    const stolen = jar.get(COOKIE)!;
    await logout();
    await completeLogin(repo, (await repo.findUser(user.id))!);
    const current = jar.get(COOKIE)!;

    jar.set(COOKIE, stolen);
    await logout();

    jar.set(COOKIE, current);
    expect((await currentUser())?.id).toBe(user.id);
  });

  it('DB が失敗しても、このブラウザの Cookie は消す', async () => {
    await completeLogin(repo, user);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(repo, 'revokeSessions').mockRejectedValue(new Error('db down'));
    await logout();
    expect(jar.has(COOKIE)).toBe(false);
  });
});

describe('Cookie の期限', () => {
  it('30 日より前は通る', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-08T00:00:00Z'), toFake: ['Date'] });
    await completeLogin(repo, user);
    vi.setSystemTime(Date.now() + 29 * DAY);
    expect((await readSession()).userId).toBe(user.id);
  });

  it('30 日を過ぎた Cookie は、値が残っていても通らない', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-08T00:00:00Z'), toFake: ['Date'] });
    await completeLogin(repo, user);
    vi.setSystemTime(Date.now() + 31 * DAY);
    expect((await readSession()).userId).toBeNull();
  });

  it('この形になる前の Cookie (世代番号も期限も無い) は通らない', async () => {
    jar.set(COOKIE, forge({ userId: user.id }));
    expect((await readSession()).userId).toBeNull();
  });

  it('期限の無い Cookie は通らない', async () => {
    jar.set(COOKIE, forge({ userId: user.id, v: 0 }));
    expect((await readSession()).userId).toBeNull();
  });

  it('期限を書き換えると署名が合わず通らない', async () => {
    await completeLogin(repo, user);
    const sig = jar.get(COOKIE)!.split('.')[1];
    const payload = Buffer.from(JSON.stringify({ userId: user.id, v: 0, exp: 9999999999 })).toString('base64url');
    jar.set(COOKIE, `${payload}.${sig}`);
    expect((await readSession()).userId).toBeNull();
  });
});
