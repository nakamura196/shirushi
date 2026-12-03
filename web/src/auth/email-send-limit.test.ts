import { describe, expect, it } from 'vitest';

import { clientIp, ipBucket } from './email-send-limit';

describe('接続元の IP', () => {
  it('Cloudflare が書き直す cf-connecting-ip を読み、送り手が付けられる x-real-ip は読まない', () => {
    const headers = new Headers({ 'x-real-ip': '192.0.2.1', 'cf-connecting-ip': '198.51.100.9' });
    expect(clientIp(headers)).toBe('198.51.100.9');
    expect(clientIp(new Headers({ 'x-real-ip': '192.0.2.1' }))).toBeNull();
  });
  it('無ければ null', () => {
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe('IP を数える単位', () => {
  it('IPv4 はそのまま', () => {
    expect(ipBucket('192.0.2.1')).toBe('192.0.2.1');
  });
  it('IPv6 の下位 64 ビットだけが違えば同じ単位', () => {
    expect(ipBucket('2001:db8:1:2:aaaa::1')).toBe(ipBucket('2001:db8:1:2:bbbb:cccc:dddd:eeee'));
  });
  it('上位 64 ビットが違えば別の単位', () => {
    expect(ipBucket('2001:db8:1:2::1')).not.toBe(ipBucket('2001:db8:1:3::1'));
  });
  it('省略の書き方が違っても同じ単位', () => {
    expect(ipBucket('2001:db8::1')).toBe(ipBucket('2001:0DB8:0:0:ffff::2'));
  });
  it('IPv4 を包んだ IPv6 は IPv4 として数える', () => {
    expect(ipBucket('::ffff:192.0.2.1')).toBe('192.0.2.1');
  });
});
