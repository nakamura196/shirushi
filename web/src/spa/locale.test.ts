import { describe, expect, it } from 'vitest';

import { localeCookieString, preferredLocale, readLocaleCookie, resolveBootLocale } from './locale';

/**
 * Each row is a curl request recorded on production (Next + next-intl middleware), 2026-11-13:
 * path, Accept-Language, NEXT_LOCALE cookie → status, Location, Set-Cookie value.
 * `/login` stands for any unprefixed page (signed-out `/projects` redirects for another reason).
 */
const RECORDED: Array<[path: string, accept: string[], cookie: string, redirect: string | undefined, set: string | undefined]> = [
  ['/', [], '', undefined, 'ja'],
  ['/', ['en-US', 'en'], '', '/en', undefined],
  ['/', ['ja'], '', undefined, undefined],
  ['/', [], 'NEXT_LOCALE=en', '/en', undefined],
  ['/', [], 'NEXT_LOCALE=ja', undefined, undefined],
  ['/', ['en'], 'NEXT_LOCALE=ja', undefined, undefined],
  ['/login', [], '', undefined, 'ja'],
  ['/login', ['en-US', 'en'], '', '/en/login', undefined],
  ['/login', [], 'NEXT_LOCALE=en', '/en/login', undefined],
  ['/login', ['en'], 'NEXT_LOCALE=ja', undefined, undefined],
  ['/nonexistent', ['en-US', 'en'], '', '/en/nonexistent', undefined],
  ['/ja', [], '', '/', 'ja'],
  ['/ja', ['en-US', 'en'], '', '/', 'ja'],
  ['/ja', ['ja'], '', '/', undefined],
  ['/ja', [], 'NEXT_LOCALE=en', '/', 'ja'],
  ['/ja', [], 'NEXT_LOCALE=ja', '/', undefined],
  ['/ja/projects', ['en-US', 'en'], '', '/projects', 'ja'],
  ['/ja/projects', ['ja'], '', '/projects', undefined],
  ['/en', [], '', undefined, 'en'],
  ['/en', ['en-US', 'en'], '', undefined, undefined],
  ['/en', ['ja'], '', undefined, 'en'],
  ['/en', [], 'NEXT_LOCALE=en', undefined, undefined],
  ['/en', [], 'NEXT_LOCALE=ja', undefined, 'en'],
  ['/en', ['en'], 'NEXT_LOCALE=ja', undefined, 'en'],
  ['/en/login', [], '', undefined, 'en'],
  ['/en/login', ['en'], 'NEXT_LOCALE=ja', undefined, 'en'],
];

describe('resolveBootLocale (as the Next middleware)', () => {
  it.each(RECORDED)('%s accept=%j cookie=%s', (path, accept, cookie, redirect, set) => {
    const r = resolveBootLocale({ pathname: path, rest: '', cookie, languages: accept }, 'ja');
    expect(r.redirect).toBe(redirect);
    expect(r.setCookie).toBe(set);
  });

  it('never redirects to another host', () => {
    const lang = { cookie: '', languages: ['ja'] };
    for (const pathname of ['/ja//evil.example', '/ja/\\evil.example', '/ja///evil.example/x']) {
      const r = resolveBootLocale({ pathname, rest: '', ...lang }, 'ja').redirect!;
      expect(r.startsWith('/')).toBe(true);
      expect(new URL(r, 'https://shirushi.ldas.jp').host).toBe('shirushi.ldas.jp');
    }
  });

  it('keeps the query and hash on a redirect', () => {
    const lang = { cookie: '', languages: ['en'] };
    expect(resolveBootLocale({ pathname: '/login', rest: '?x=1#a', ...lang }, 'ja').redirect).toBe('/en/login?x=1#a');
    expect(resolveBootLocale({ pathname: '/ja/login', rest: '?x=1', ...lang }, 'ja').redirect).toBe('/login?x=1');
  });

  it('decides the locale it renders in', () => {
    expect(resolveBootLocale({ pathname: '/en/x', rest: '', cookie: 'NEXT_LOCALE=ja', languages: [] }, 'ja').locale).toBe('en');
    expect(resolveBootLocale({ pathname: '/x', rest: '', cookie: '', languages: ['fr', 'ja'] }, 'ja').locale).toBe('ja');
  });

  it('works with en as the default locale (NEXT_PUBLIC_DEFAULT_LOCALE)', () => {
    expect(resolveBootLocale({ pathname: '/x', rest: '', cookie: '', languages: ['ja'] }, 'en').redirect).toBe('/ja/x');
    expect(resolveBootLocale({ pathname: '/en/x', rest: '', cookie: '', languages: ['en'] }, 'en').redirect).toBe('/x');
  });
});

describe('helpers', () => {
  it('matches languages by primary subtag, first wins', () => {
    expect(preferredLocale(['fr-FR', 'en-GB', 'ja'])).toBe('en');
    expect(preferredLocale(['ja-JP'])).toBe('ja');
    expect(preferredLocale(['fr', 'de'])).toBeUndefined();
    expect(preferredLocale([])).toBeUndefined();
  });

  it('reads only a known locale from the cookie header', () => {
    expect(readLocaleCookie('a=1; NEXT_LOCALE=en; b=2')).toBe('en');
    expect(readLocaleCookie('NEXT_LOCALE=fr')).toBeUndefined();
    expect(readLocaleCookie('')).toBeUndefined();
  });

  it('writes the cookie as next-intl does', () => {
    expect(localeCookieString('en')).toBe('NEXT_LOCALE=en;path=/;sameSite=lax;');
  });
});
