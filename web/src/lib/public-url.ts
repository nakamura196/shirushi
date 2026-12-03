/**
 * サーバーから取りに行ってよい URL か (SSRF、サーバーを踏み台に内部へ届かせる攻撃の対策)。
 *
 * IIIF マニフェストの URL は利用者が渡す。ログインできれば誰でも自分のプロジェクトを作れるので、
 * 「利用者」は実質だれでもよい。ここで内部の宛先を断らないと、サーバーの中からしか
 * 見えない場所へ、サーバーの名前で問い合わせができてしまう。
 *
 * **見ているのは URL の字面だけ。** 公開のホスト名が内部の IP を指す場合 (DNS の細工) は
 * ここでは止まらない。Workers の実行環境からは DNS を引いて確かめる手段が
 * 揃わないため。どちらの環境にも、こちらが置いた内部サービスはない。
 */

function privateIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/** 取りに行けないなら、その理由 (利用者に見せる文)。行けるなら null。 */
export function blockedFetchReason(u: URL): string | null {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'http(s) の URL ではありません';
  if (u.username || u.password) return 'URL に認証情報を含められません';

  // URL の解析で 2130706433 や 0x7f.1 のような書き方も 127.0.0.1 に揃っている。
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  // IPv6 の直書きは内部の表し方が多く (::1, ::ffff:127.0.0.1 ...)、公開の IIIF で使う場面もない。
  if (host.startsWith('[')) return 'IPv6 アドレスの直書きは使えません';
  if (privateIpv4(host)) return '内部ネットワーク宛の URL は使えません';
  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return '内部ネットワーク宛の URL は使えません';
  }
  return null;
}
