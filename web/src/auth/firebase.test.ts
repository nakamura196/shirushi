import { describe, expect, it } from 'vitest';

import { classifyError, emailLoginEnabled, extractOobCode } from './firebase';

describe('Identity Toolkit のエラーの振り分け', () => {
  it('1 日の上限は quota', () => {
    expect(classifyError(400, 'QUOTA_EXCEEDED : Exceeded quota for email sign-in.')).toBe('quota');
    expect(classifyError(429, 'anything')).toBe('quota');
  });
  it('使用済み・期限切れのリンクは expired', () => {
    expect(classifyError(400, 'INVALID_OOB_CODE')).toBe('expired');
    expect(classifyError(400, 'EXPIRED_OOB_CODE')).toBe('expired');
  });
  it('アドレスの形式', () => {
    expect(classifyError(400, 'INVALID_EMAIL')).toBe('invalid_email');
  });
  it('知らないものは failed', () => {
    expect(classifyError(500, 'INTERNAL')).toBe('failed');
  });
});

describe('戻ってきた URL から番号を取り出す', () => {
  it('クエリに直接付いている形', () => {
    const u = new URL('https://x.invalid/api/auth/callback/email?apiKey=k&mode=signIn&oobCode=abc&lang=ja');
    expect(extractOobCode(u)).toBe('abc');
  });
  it('link に包まれている形', () => {
    const inner = 'https://p.firebaseapp.com/__/auth/action?mode=signIn&oobCode=xyz';
    const u = new URL(`https://x.invalid/api/auth/callback/email?link=${encodeURIComponent(inner)}`);
    expect(extractOobCode(u)).toBe('xyz');
  });
  it('ログインのリンクでなければ null', () => {
    expect(extractOobCode(new URL('https://x.invalid/?mode=resetPassword&oobCode=abc'))).toBeNull();
    expect(extractOobCode(new URL('https://x.invalid/'))).toBeNull();
  });
});

describe('メールの入口を出すか', () => {
  it('API キーが無い・op:// のままなら出さない', () => {
    expect(emailLoginEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(emailLoginEnabled({ SHIRYO_FIREBASE_API_KEY: 'op://Personal/x/y' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(emailLoginEnabled({ SHIRYO_FIREBASE_API_KEY: 'AIza-test' } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
});
