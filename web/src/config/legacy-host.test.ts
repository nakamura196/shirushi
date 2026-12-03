import { describe, expect, it } from 'vitest';

import { legacyRedirect } from './legacy-host';

const env = {
  SHIRYO_SITE_URL: 'https://anno-studio.ldas.jp',
  SHIRYO_LEGACY_HOSTS: 'shiryo-studio.ldas.jp',
} as unknown as NodeJS.ProcessEnv;

describe('旧ドメインからの転送', () => {
  it('同じパスとクエリのまま新ドメインへ', () => {
    expect(
      legacyRedirect(new URL('https://shiryo-studio.ldas.jp/en/projects/abc?tab=review'), env),
    ).toBe('https://anno-studio.ldas.jp/en/projects/abc?tab=review');
  });
  it('API も転送する', () => {
    expect(legacyRedirect(new URL('https://shiryo-studio.ldas.jp/api/v1/projects'), env)).toBe(
      'https://anno-studio.ldas.jp/api/v1/projects',
    );
  });
  it('新ドメイン・ローカルはそのまま', () => {
    expect(legacyRedirect(new URL('https://anno-studio.ldas.jp/'), env)).toBeNull();
    expect(legacyRedirect(new URL('http://localhost:3001/'), env)).toBeNull();
  });
  it('設定が無ければ何もしない', () => {
    expect(legacyRedirect(new URL('https://shiryo-studio.ldas.jp/'), {} as NodeJS.ProcessEnv)).toBeNull();
  });
  it('旧ドメインが 2 つあっても、どちらも新ドメインへ 1 回で送る (2026-11-16 の改名)', () => {
    const renamed = {
      SHIRYO_SITE_URL: 'https://shirushi.ldas.jp',
      SHIRYO_LEGACY_HOSTS: 'anno-studio.ldas.jp,shiryo-studio.ldas.jp',
    } as unknown as NodeJS.ProcessEnv;
    expect(legacyRedirect(new URL('https://anno-studio.ldas.jp/en/projects/abc?tab=review'), renamed)).toBe(
      'https://shirushi.ldas.jp/en/projects/abc?tab=review',
    );
    expect(legacyRedirect(new URL('https://shiryo-studio.ldas.jp/api/v1/projects'), renamed)).toBe(
      'https://shirushi.ldas.jp/api/v1/projects',
    );
    expect(legacyRedirect(new URL('https://shirushi.ldas.jp/'), renamed)).toBeNull();
  });
  it('転送先と転送元が同じなら転送しない (無限転送の防止)', () => {
    const loop = { SHIRYO_SITE_URL: 'https://shiryo-studio.ldas.jp', SHIRYO_LEGACY_HOSTS: 'shiryo-studio.ldas.jp' } as unknown as NodeJS.ProcessEnv;
    expect(legacyRedirect(new URL('https://shiryo-studio.ldas.jp/'), loop)).toBeNull();
  });
});
