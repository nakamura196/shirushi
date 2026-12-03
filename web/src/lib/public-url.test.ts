import { describe, expect, it, vi } from 'vitest';

import { HttpError } from './api';
import { fetchIiifJson } from './metadata';
import { blockedFetchReason } from './public-url';

const blocked = (s: string) => blockedFetchReason(new URL(s)) !== null;

describe('サーバーから取りに行ってよい URL か', () => {
  it.each([
    'http://127.0.0.1:3048/secret.json',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://10.0.0.1/',
    'http://172.31.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/',
    'https://0.0.0.0/',
    'http://localhost:3048/',
    'http://LOCALHOST./',
    'http://foo.localhost/',
    'http://printer.local/',
    'http://metadata.google.internal/',
    'http://intranet/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://user:pass@example.org/',
    'ftp://example.org/',
  ])('%s は断る', (u) => {
    expect(blocked(u)).toBe(true);
  });

  it.each([
    'https://clioapi.hi.u-tokyo.ac.jp/shipsapi/v1/w10/manifest.json',
    'http://iiif.example.org:8182/iiif/3/x/manifest',
    'https://8.8.8.8/x.json',
    'https://172.32.0.1/x.json',
  ])('%s は通す', (u) => {
    expect(blocked(u)).toBe(false);
  });
});

describe('fetchIiifJson の転送の扱い', () => {
  const json = () => new Response('{"ok":true}', { status: 200 });
  const moved = (location: string) => new Response(null, { status: 302, headers: { location } });

  it('内部の URL には問い合わせない', async () => {
    const f = vi.fn();
    await expect(fetchIiifJson('http://127.0.0.1/x', f as unknown as typeof fetch)).rejects.toMatchObject({ status: 400 });
    expect(f).not.toHaveBeenCalled();
  });

  it('公開の URL から内部へ転送されたら、転送先に問い合わせない', async () => {
    const f = vi.fn().mockResolvedValueOnce(moved('http://169.254.169.254/latest/'));
    await expect(fetchIiifJson('https://a.example.org/m', f as unknown as typeof fetch)).rejects.toBeInstanceOf(HttpError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('公開の URL への転送は追う。相対の転送先も解決する', async () => {
    const f = vi.fn().mockResolvedValueOnce(moved('/v2/m')).mockResolvedValueOnce(json());
    await expect(fetchIiifJson('http://a.example.org/m', f as unknown as typeof fetch)).resolves.toEqual({ ok: true });
    expect(f.mock.calls[1][0]).toBe('http://a.example.org/v2/m');
    expect(f.mock.calls[0][1].redirect).toBe('manual');
  });

  it('転送が続きすぎたら打ち切る', async () => {
    const f = vi.fn().mockImplementation(async () => moved('https://a.example.org/again'));
    await expect(fetchIiifJson('https://a.example.org/m', f as unknown as typeof fetch)).rejects.toMatchObject({ status: 502 });
    expect(f).toHaveBeenCalledTimes(6);
  });
});
