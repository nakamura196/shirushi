/**
 * メールのログインリンクを送る回数の制限。
 *
 * Firebase の無料枠は 1 日 5 通で、anno.ldas.jp と共用。Cookie だけの制限では、
 * Cookie を送らないプログラムからの連打を止められないので、サーバーで数える。
 *
 * **これで防げないこと:** Firebase の Web API キーは公開値なので、こちらのサーバーを通さず
 * Google に直接送信を頼まれると数えられない。それを塞ぐには、送信を Firebase から
 * 自前のメール送信に替える必要がある。使い切られても止まるのはその日のメールログインだけで、
 * Google ログインとログイン済みの人には影響しない。
 */

import { keyedHash, sessionSecret } from '@/auth/session-token';
import { requestContext } from '@/server/request-context';
import { repositoryFromEnv } from '@/storage';

/** 同じアドレスへの 1 日の上限。特定の人へのメールの連打を防ぐ。迷惑メールに入って送り直す分は見込む。 */
export const MAX_SENDS_PER_EMAIL = 3;
/** 同じ接続元からの 1 日の上限。1 か所から 5 通の枠を使い切らせない。 */
export const MAX_SENDS_PER_IP = 3;

/**
 * 接続元の IP。**配備先が必ず上書きするヘッダーだけを読む。**
 * 本番は Cloudflare Workers で、Cloudflare は cf-connecting-ip を毎回書き直す。
 * x-real-ip や x-forwarded-for は送り手がそのまま付けられるので読まない
 * (読むと、値を偽って制限を逃れられる)。
 */
export function clientIp(headers: Headers): string | null {
  const raw = headers.get('cf-connecting-ip');
  return raw?.trim() || null;
}

/**
 * IP を数える単位にそろえる。IPv6 は 1 契約に下位 64 ビット分が丸ごと割り当てられるので、
 * アドレスごとに数えると、住所を変えるだけで上限を逃れられる。上位 64 ビットで数える。
 */
export function ipBucket(ip: string): string {
  const lower = ip.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!lower.includes(':')) return lower;

  const [head, tail] = lower.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}

/**
 * 送ってよければ回数を 1 つ足して true を返す。
 *
 * **IP を先に数える。** アドレスを先に数えると、上限に達した 1 か所からの要求でも
 * そのアドレスの回数が増え、狙った人のメールログインを 1 か所から止められてしまう。
 *
 * 数えられないとき (データベースの不具合、表がまだ無いなど) は送る。
 * 回数の制限のせいでログインできなくなるほうが、制限が一時的に効かないより困るため。
 */
export async function allowEmailSend(input: {
  email: string;
  ip: string | null;
  now?: Date;
}): Promise<boolean> {
  const day = (input.now ?? new Date()).toISOString().slice(0, 10);
  try {
    const { env } = await requestContext();
    const repo = repositoryFromEnv(env);
    if (!repo) throw new Error('No database configured');
    const secret = sessionSecret(env);
    if (input.ip) {
      const key = keyedHash(`email-send:ip:${ipBucket(input.ip)}`, secret);
      if (!(await repo.takeEmailSendSlot(key, day, MAX_SENDS_PER_IP))) return false;
    } else {
      console.warn('[auth] email send limit: client IP is unknown');
    }
    const key = keyedHash(`email-send:email:${input.email}`, secret);
    if (!(await repo.takeEmailSendSlot(key, day, MAX_SENDS_PER_EMAIL))) return false;
    await repo.pruneEmailSendCounts(day);
    return true;
  } catch (e) {
    console.error('[auth] email send limit is not working:', e);
    return true;
  }
}
