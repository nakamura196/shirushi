/**
 * Cloudflare Worker 環境 (`getCloudflareContext()` が返す `env`) の型。
 * 本来は `wrangler types` が生成するものだが、ビルド手順を増やさないために
 * 最小限を手で置いている。バインディングを足したら:
 *   npx wrangler types
 */
import type { D1Database } from '@cloudflare/workers-types';

declare global {
  interface CloudflareEnv {
    /** wrangler.jsonc の [[d1_databases]] binding = "DB" */
    DB: D1Database;

    // 秘密でない設定 (wrangler.jsonc の [vars])
    SHIRYO_TITLE?: string;
    SHIRYO_GOOGLE_CLIENT_ID?: string;
    SHIRYO_ALLOWED_EMAIL_DOMAINS?: string;
    /** 旧ドメイン (カンマ区切り)。SHIRYO_SITE_URL の同じパスへ転送する。src/config/legacy-host.ts */
    SHIRYO_LEGACY_HOSTS?: string;
    NEXT_PUBLIC_IMAGE_PROXY_BASE?: string;

    // 秘密情報 — `wrangler secret put` で入れる。wrangler.jsonc には書かない。
    SHIRYO_SESSION_SECRET?: string;
    SHIRYO_GOOGLE_CLIENT_SECRET?: string;
    /** メールのログインリンク (任意)。未設定ならメールの入口を出さない */
    SHIRYO_FIREBASE_API_KEY?: string;
  }
}

export {};
