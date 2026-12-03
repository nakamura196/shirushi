/**
 * メールのログインリンクの送信の、回数の制限。
 *
 * 見たいのは「Cookie を送らないプログラムからでも止まる」こと。そのため各要求の前に Cookie を消す。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = new Map<string, string>();

vi.mock('@/server/request-context', () => ({
  requestContext: async () => ({
    env: { SHIRYO_SESSION_SECRET: 'test-secret-at-least-16-chars' },
    cookies: async () => ({
      get: (name: string) => jar.get(name),
      set: (name: string, value: string) => jar.set(name, value),
      delete: (name: string) => jar.delete(name),
    }),
  }),
}));
vi.mock('@/storage', async () => {
  const { routeState } = await import('@/lib/testing/route-harness');
  return { repositoryFromEnv: () => routeState.repo, getRepository: async () => routeState.repo };
});
vi.mock('@/auth/login', () => ({ loginPath: (locale: string) => `/${locale}/login` }));
vi.mock('@/auth/firebase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/firebase')>()),
  firebaseApiKey: () => 'test-key',
  sendSignInLink: vi.fn(async () => undefined),
}));

import { sendSignInLink } from '@/auth/firebase';
import { MAX_SENDS_PER_EMAIL, MAX_SENDS_PER_IP } from '@/auth/email-send-limit';
import { createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { POST } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
  jar.clear();
  vi.mocked(sendSignInLink).mockClear();
});

async function send(email: string, ip: string, keepCookies = false): Promise<string> {
  if (!keepCookies) jar.clear();
  const form = new FormData();
  form.set('email', email);
  form.set('locale', 'ja');
  const res = await POST(
    new Request('https://example.test/api/auth/email/start', {
      method: 'POST',
      headers: { origin: 'https://example.test', 'cf-connecting-ip': ip },
      body: form,
    }),
  );
  return res.headers.get('location') ?? '';
}

describe('送信の回数の制限', () => {
  it('上限までは送れて、Cookie が無くても同じアドレスへの次の 1 通は止まる', async () => {
    for (let i = 0; i < MAX_SENDS_PER_EMAIL; i++) {
      expect(await send('a@example.test', `192.0.2.${i + 1}`)).toContain('sent=');
    }
    expect(await send('a@example.test', '192.0.2.99')).toContain('email_error=limited');
    expect(sendSignInLink).toHaveBeenCalledTimes(MAX_SENDS_PER_EMAIL);
  });

  it('同じ接続元からは、アドレスを変えても上限で止まる', async () => {
    for (let i = 0; i < MAX_SENDS_PER_IP; i++) {
      expect(await send(`u${i}@example.test`, '192.0.2.1')).toContain('sent=');
    }
    expect(await send('other@example.test', '192.0.2.1')).toContain('email_error=limited');
    expect(sendSignInLink).toHaveBeenCalledTimes(MAX_SENDS_PER_IP);
  });

  it('上限に達した接続元からの要求では、狙われたアドレスの回数は増えない', async () => {
    for (let i = 0; i < MAX_SENDS_PER_IP; i++) await send(`u${i}@example.test`, '192.0.2.1');
    for (let i = 0; i < 10; i++) await send('victim@example.test', '192.0.2.1');

    expect(await send('victim@example.test', '198.51.100.1')).toContain('sent=');
  });

  it('大文字と小文字の違いでは別のアドレスにならない', async () => {
    for (let i = 0; i < MAX_SENDS_PER_EMAIL; i++) await send('a@example.test', `192.0.2.${i + 1}`);
    expect(await send('A@Example.TEST', '192.0.2.99')).toContain('email_error=limited');
  });

  it('60 秒の待ち時間で断った要求は、回数に数えない', async () => {
    await send('a@example.test', '192.0.2.1');
    for (let i = 0; i < 10; i++) {
      expect(await send('a@example.test', '192.0.2.1', true)).toContain('email_error=cooldown');
    }
    expect(await send('a@example.test', '192.0.2.1')).toContain('sent=');
  });

  it('形式の誤りで断った要求は、回数に数えない', async () => {
    for (let i = 0; i < 10; i++) await send('not-an-address', '192.0.2.1');
    expect(await send('a@example.test', '192.0.2.1')).toContain('sent=');
  });

  it('数えられないときは、制限せずに送る', async () => {
    const spy = vi.spyOn(t.repo, 'takeEmailSendSlot').mockRejectedValue(new Error('no such table'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await send('a@example.test', '192.0.2.1')).toContain('sent=');
    expect(log).toHaveBeenCalled();

    spy.mockRestore();
    log.mockRestore();
  });
});
