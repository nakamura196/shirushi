/**
 * 環境変数を読む唯一の場所。他はここが返す型付きの値だけを見る。
 *
 * 秘密情報 (SESSION_SECRET / GOOGLE_CLIENT_SECRET) は wrangler.jsonc に書かない。
 * `wrangler secret put` で入れる (docs/CLOUDFLARE.md)。
 */

export interface AppConfig {
  title: string;
  /** 画像 CORS プロキシ (workers/img-proxy) の URL。空なら直接取得のみ。 */
  imageProxyBase: string;
  /** サインアップを許可するメールドメイン。空なら制限しない。 */
  allowedEmailDomains: string[];
}

export function appConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const domains = (env.SHIRYO_ALLOWED_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    title: env.SHIRYO_TITLE ?? 'Shirushi',
    imageProxyBase: (env.NEXT_PUBLIC_IMAGE_PROXY_BASE ?? '').replace(/\/$/, ''),
    allowedEmailDomains: domains,
  };
}

/** 所属を限定して運用したい場合のドメイン制限。既定は無制限。 */
export function emailAllowed(email: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const { allowedEmailDomains } = appConfig(env);
  if (!allowedEmailDomains.length) return true;
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return allowedEmailDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
}
