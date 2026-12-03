/**
 * The UI languages and the default one, without next-intl, so server code (auth/login.ts) and the
 * Hono Worker can read them. i18n/routing.ts builds the next-intl routing from these.
 */

export const LOCALES = ['en', 'ja'] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * 既定の言語。**ja 固定にしない** — 配備する機関によって既定にしたい言語が違う。
 *
 * ブラウザ側 (`Link` / `useRouter`) も同じ routing を読むので、**ビルド時に
 * 焼き込まれる `NEXT_PUBLIC_*` でなければ届かない**。wrangler の実行時 vars に
 * 置いてもクライアントには渡らないため、`.env.production` に置くこと。
 *
 * 知らない値は黙って ja に倒す。ここで落とすと全画面が落ちるので、
 * 「タイプミスで配備そのものが止まる」形にはしない。
 */
export const DEFAULT_LOCALE: Locale = LOCALES.includes(process.env.NEXT_PUBLIC_DEFAULT_LOCALE as Locale)
  ? (process.env.NEXT_PUBLIC_DEFAULT_LOCALE as Locale)
  : 'ja';
