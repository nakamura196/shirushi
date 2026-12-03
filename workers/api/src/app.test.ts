/**
 * Hono の Worker が、画面の Worker の /api/v1 と同じ規則で答えるかのテスト。
 * 処理の本体は共用なので、ここで確かめるのは入口の違い (Cookie の読み方・鍵の扱い・道) だけ。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { sessionUser } from '@/auth';
import { clearSession, writeSession } from '@/auth/session';
import { signSession } from '@/auth/session-token';
import { newApiKey, PROJECT_KEY_PREFIX } from '@/lib/apikey';
import type { FakeD1Database } from '@/storage/testing/d1-fake';
import { createTestRepo, makeChars, seedProject, seedUser, type SeededProject } from '@/storage/testing/harness';
import type { Repository, User } from '@/storage/types';

import { repositoryFromEnv as repositoryFor } from '@/storage';

import { BASE, BUILD_HEADER, createApp, type Env } from './app';

const SECRET = 'test-secret-0123456789abcdef'; // gitleaks:allow (テスト用の固定値)
process.env.SHIRYO_SESSION_SECRET = SECRET; // signSession が読む
const HOST = 'https://anno-studio.example';

let repo: Repository;
let db: FakeD1Database;
let s: SeededProject;
let env: Env;

beforeEach(async () => {
  const t = createTestRepo();
  repo = t.repo;
  db = t.db;
  s = await seedProject(repo);
  await repo.bulkInsertAnnotations(s.canvasId, makeChars(2), [], s.owner.id);
  env = { DB: db as unknown as Env['DB'], SHIRYO_SESSION_SECRET: SECRET };
});

const cookieOf = (u: User) => `shiryo_session=${signSession({ userId: u.id, sessionVersion: u.sessionVersion })}`;

function call(method: string, path: string, opts: { user?: User; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.user) headers.cookie = cookieOf(opts.user);
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  return createApp().request(
    `${HOST}${BASE}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    env,
  );
}

async function firstChar() {
  return (await repo.listChars(s.canvasId))[0];
}

describe('文字の修正', () => {
  it('ログインした編集者は直せて、出所が fixed になる', async () => {
    const c = await firstChar();
    const res = await call('PATCH', `/chars/${c.id}`, { user: s.owner, body: { t: '漢' } });
    expect(res.status).toBe(200);
    const { char } = (await res.json()) as { char: { text: string; provenance: string } };
    expect(char).toMatchObject({ text: '漢', provenance: 'fixed' });
  });

  it('未ログインは 401、偽の Cookie も 401', async () => {
    const c = await firstChar();
    expect((await call('PATCH', `/chars/${c.id}`, { body: { t: 'x' } })).status).toBe(401);
    const res = await call('PATCH', `/chars/${c.id}`, {
      body: { t: 'x' },
      headers: { cookie: 'shiryo_session=eyJ1c2VySWQiOiJ4In0.forged' },
    });
    expect(res.status).toBe(401);
  });

  it('別の鍵で署名した Cookie は通らない (開発用の鍵へ落ちない)', async () => {
    const c = await firstChar();
    process.env.SHIRYO_SESSION_SECRET = 'another-secret-0123456789';
    const forged = signSession({ userId: s.owner.id, sessionVersion: s.owner.sessionVersion });
    process.env.SHIRYO_SESSION_SECRET = SECRET;
    const res = await call('PATCH', `/chars/${c.id}`, {
      body: { t: 'x' },
      headers: { cookie: `shiryo_session=${forged}` },
    });
    expect(res.status).toBe(401);
  });

  it('別のサイトからの送信は 403', async () => {
    const c = await firstChar();
    const res = await call('PATCH', `/chars/${c.id}`, {
      user: s.owner,
      body: { t: 'x' },
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
  });

  it('画面が見ていた読みと違えば 409 で、書き込まない', async () => {
    const c = await firstChar();
    const res = await call('PATCH', `/chars/${c.id}`, {
      user: s.owner,
      body: { t: 'x', expect: { t: '別の読み', st: c.provenance } },
    });
    expect(res.status).toBe(409);
    expect((await firstChar()).text).toBe(c.text);
  });

  it('メンバーでない人には 404 (存在を漏らさない)', async () => {
    const c = await firstChar();
    const stranger = await seedUser(repo, 'stranger');
    expect((await call('PATCH', `/chars/${c.id}`, { user: stranger, body: { t: 'x' } })).status).toBe(404);
  });

  it('人の API キーでも通る。プロジェクトの連携用キーは 401', async () => {
    const c = await firstChar();
    const k = newApiKey();
    await repo.createApiKey(s.owner.id, 'cli', k.prefix, k.hash);
    const ok = await call('PATCH', `/chars/${c.id}`, { body: { t: 'y' }, headers: { authorization: `Bearer ${k.key}` } });
    expect(ok.status).toBe(200);
    const pk = await call('PATCH', `/chars/${c.id}`, {
      body: { t: 'y' },
      headers: { authorization: `Bearer ${PROJECT_KEY_PREFIX}doesnotmatter` },
    });
    expect(pk.status).toBe(401);
  });

  it('削除できる', async () => {
    const c = await firstChar();
    expect((await call('DELETE', `/chars/${c.id}`, { user: s.owner })).status).toBe(200);
    expect((await repo.listChars(s.canvasId)).some((x) => x.id === c.id)).toBe(false);
  });
});

describe('作業中の札', () => {
  beforeEach(async () => {
    await repo.updateProject(s.project.id, { workflow: 'koui' });
  });

  it('取れて、他の人には取れず、force なら奪える。外せる', async () => {
    const other = await seedUser(repo, 'other', '他の人');
    await repo.setMemberRole(s.project.id, other.id, 'editor');
    const path = `/canvases/${s.canvasId}/koui-claim`;
    expect(await (await call('POST', path, { user: s.owner, body: {} })).json()).toMatchObject({ mine: true });
    expect(await (await call('POST', path, { user: other, body: {} })).json()).toMatchObject({
      mine: false,
      holder: { userId: s.owner.id },
    });
    expect(await (await call('POST', path, { user: other, body: { force: true } })).json()).toMatchObject({
      mine: true,
    });
    expect((await call('DELETE', path, { user: other })).status).toBe(200);
  });

  it('校異の確認でないプロジェクトでは 400', async () => {
    await repo.updateProject(s.project.id, { workflow: null });
    expect((await call('POST', `/canvases/${s.canvasId}/koui-claim`, { user: s.owner, body: {} })).status).toBe(400);
  });
});

describe('変更の有無・入口', () => {
  it('revision を返す', async () => {
    const res = await call('GET', `/canvases/${s.canvasId}/revision`, { user: s.owner });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(typeof ((await res.json()) as { revision: unknown }).revision).toBe('number');
  });

  it('受けない道は JSON の 404', async () => {
    const res = await call('GET', `/projects/${s.project.id}/no-such-route`, { user: s.owner });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });

  it('旧ドメインの API は、新ドメインの同じ道とクエリへ 308 (Next の middleware と同じ)', async () => {
    const legacy = { ...env, SHIRYO_SITE_URL: HOST, SHIRYO_LEGACY_HOSTS: 'old.example' } as Env;
    const res = await createApp().request(
      `https://old.example/api/v1/canvases/${s.canvasId}/revision?x=1`,
      { method: 'POST' },
      legacy,
    );
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe(`${HOST}/api/v1/canvases/${s.canvasId}/revision?x=1`);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    // The new host itself is not redirected.
    const own = await createApp().request(`${HOST}${BASE}/canvases/${s.canvasId}/revision`, { headers: { cookie: cookieOf(s.owner) } }, legacy);
    expect(own.status).toBe(200);
  });

  it('鍵が設定されていなければ、ログイン済みでも 500 で止まる', async () => {
    env = { ...env, SHIRYO_SESSION_SECRET: undefined };
    const res = await call('GET', `/canvases/${s.canvasId}/revision`, { user: s.owner });
    expect(res.status).toBe(500);
  });

  it('データベースが設定されていなければ 500 (別の場所へ書かない)', async () => {
    env = { SHIRYO_SESSION_SECRET: SECRET };
    const res = await call('GET', `/canvases/${s.canvasId}/revision`, { user: s.owner });
    expect(res.status).toBe(500);
  });
});

describe('データベースの選び方 (web/src/storage/index.ts と同じ)', () => {
  it('TURSO_DATABASE_URL があれば、D1 があっても Turso を使う', () => {
    // 2026-11-14: 本番のデータは Turso にあるのに、D1 (10/05 で止まった写し) へ書いていた。
    const d1 = { prepare: () => { throw new Error('D1 must not be used'); } } as unknown as Env['DB'];
    const r = repositoryFor({ DB: d1, TURSO_DATABASE_URL: 'libsql://example.turso.io', TURSO_AUTH_TOKEN: 't' });
    expect(r).not.toBeNull();
  });

  it('どちらも無ければ null', () => {
    expect(repositoryFor({})).toBeNull();
  });
});

describe('web のサーバのコードが、Hono のリクエストの中で動く (計画の手順 A)', () => {
  // 本番の道は足さず、テストの中だけで道を 1 本足して確かめる。
  function probe(handler: Parameters<ReturnType<typeof createApp>['get']>[1], user?: User) {
    const app = createApp();
    app.get(`${BASE}/__probe`, handler);
    return app.request(`${HOST}${BASE}/__probe`, { headers: user ? { cookie: cookieOf(user) } : {} }, env);
  }

  it('Cookie の持ち主を、Next と同じ関数で割り出せる', async () => {
    const res = await probe(async (c) => c.json({ id: (await sessionUser())?.id ?? null }), s.owner);
    expect(await res.json()).toEqual({ id: s.owner.id });
  });

  it('鍵は Worker の束縛から読む (process.env の鍵では通らない)', async () => {
    env = { ...env, SHIRYO_SESSION_SECRET: 'another-secret-0123456789' };
    const res = await probe(async (c) => c.json({ id: (await sessionUser())?.id ?? null }), s.owner);
    expect(await res.json()).toEqual({ id: null });
  });

  it('ログインの Cookie を、Next と同じ属性で応答に書く', async () => {
    const res = await probe(async (c) => {
      await writeSession({ userId: s.owner.id, sessionVersion: s.owner.sessionVersion });
      return c.json({ ok: true });
    });
    const set = res.headers.get('set-cookie') ?? '';
    expect(set).toMatch(/^shiryo_session=[\w-]+\.[\w-]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax/);
    // 書いた Cookie で、そのまま本人として通る。
    const token = set.split(';')[0];
    const app = createApp();
    app.get(`${BASE}/__who`, async (c) => c.json({ id: (await sessionUser())?.id ?? null }));
    const who = await app.request(`${HOST}${BASE}/__who`, { headers: { cookie: token } }, env);
    expect(await who.json()).toEqual({ id: s.owner.id });
  });

  it('ログアウトでは Cookie を消す指示を返す', async () => {
    const res = await probe(async (c) => {
      await clearSession();
      return c.json({ ok: true });
    }, s.owner);
    expect(res.headers.get('set-cookie')).toMatch(/^shiryo_session=; Path=\/; Max-Age=0; Expires=/);
  });
});

describe('API 全体を受ける (計画の手順 B)', () => {
  const req = (path: string, init: RequestInit = {}) => createApp().request(`${HOST}${path}`, init, env);

  it('/api/v1 の道も、/api/w/v1 の同じ道も受ける', async () => {
    for (const base of ['/api/v1', '/api/w/v1']) {
      const res = await req(`${base}/me`, { headers: { cookie: cookieOf(s.owner) } });
      expect(res.status, base).toBe(200);
      expect(((await res.json()) as { user: { id: string } }).user.id).toBe(s.owner.id);
    }
  });

  it('道はあるが受けない method は 405 (Next と同じ)。GET の道は HEAD も受ける', async () => {
    const res = await req('/api/v1/me', { method: 'PUT', headers: { cookie: cookieOf(s.owner) } });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toContain('GET');
    const head = await req('/api/v1/me', { method: 'HEAD', headers: { cookie: cookieOf(s.owner) } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('画面の Worker と同じ守りのヘッダを付ける', async () => {
    const res = await req('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('仕様書と API リファレンスを返す', async () => {
    const spec = await req('/api/openapi');
    expect(spec.status).toBe(200);
    expect(((await spec.json()) as { openapi: string }).openapi).toMatch(/^3\./);
    const docs = await req('/api-docs');
    expect(docs.headers.get('content-type')).toContain('text/html');
    expect(await docs.text()).toContain('data-url="/api/openapi"');
  });

  describe('ログイン', () => {
    beforeEach(() => {
      process.env.SHIRYO_GOOGLE_CLIENT_ID = 'client-id-for-test';
    });

    it('Google の開始: state を Cookie に置いて Google へ送る', async () => {
      const res = await req('/api/auth/google/start?next=/projects/x');
      expect(res.status).toBe(307);
      const loc = new URL(res.headers.get('location')!);
      expect(loc.host).toBe('accounts.google.com');
      expect(loc.searchParams.get('redirect_uri')).toBe(`${HOST}/api/auth/callback/google`);
      const cookies = res.headers.getSetCookie();
      const state = cookies.find((c) => c.startsWith('g_state='))!;
      expect(state).toMatch(/; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax/);
      expect(state.split(';')[0]).toBe(`g_state=${loc.searchParams.get('state')}`);
      expect(cookies.some((c) => c.startsWith('g_next=%2Fprojects%2Fx;'))).toBe(true);
    });

    it('Google の戻り: state が違えば理由つきで戻し、state の Cookie を消す', async () => {
      const res = await req('/api/auth/callback/google?code=c&state=other', { headers: { cookie: 'g_state=mine' } });
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toBe(`${HOST}/?login_error=state_mismatch`);
      expect(res.headers.getSetCookie().some((c) => /^g_state=; Path=\/; Max-Age=0/.test(c))).toBe(true);
    });

    it('メールの送信: 別のサイトからのフォームは 403', async () => {
      const res = await req('/api/auth/email/start', {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
        body: 'email=a%40example.com',
      });
      expect(res.status).toBe(403);
    });

    it('メールのリンクの戻り: 番号が無ければログイン画面へ戻す (言語は Cookie から)', async () => {
      const res = await req('/api/auth/callback/email', { headers: { cookie: 'e_locale=en' } });
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toBe(`${HOST}/en/login?email_error=expired`);
    });
  });
});

describe('どの版の Worker が答えたか (配備後の確認が読む)', () => {
  const get = (path: string, e: Env) => createApp().request(`${HOST}${path}`, {}, e);

  it('SHIRYO_BUILD があれば、ログインしていない 401 にも 404 にも版が付く', async () => {
    const e = { ...env, SHIRYO_BUILD: 'abc1234' };
    const me = await get(`${BASE}/me`, e);
    expect(me.status).toBe(401);
    expect(me.headers.get(BUILD_HEADER)).toBe('abc1234');
    const missing = await get(`${BASE}/no-such-path`, e);
    expect(missing.status).toBe(404);
    expect(missing.headers.get(BUILD_HEADER)).toBe('abc1234');
  });

  it('鍵が無くて止めた 500 にも付く', async () => {
    const res = await get(`${BASE}/me`, { SHIRYO_BUILD: 'abc1234' });
    expect(res.status).toBe(500);
    expect(res.headers.get(BUILD_HEADER)).toBe('abc1234');
  });

  it('SHIRYO_BUILD が無ければ付けない (手で配備したとき)', async () => {
    const res = await get(`${BASE}/me`, env);
    expect(res.headers.has(BUILD_HEADER)).toBe(false);
  });
});
