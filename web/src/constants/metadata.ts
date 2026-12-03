/**
 * サイト共通のメタデータ。
 *
 * **オリジンを直書きしない。** `SHIRYO_SITE_URL` で与える (本番は wrangler.jsonc の vars)。設定を忘れると canonical や OGP の URL が開発機を
 * 指したまま本番に出るので、既定は開発の入口 (ポート 3001) に合わせてある。
 *
 * なお OAuth のリダイレクト URI はここを使わず、**リクエストのオリジンから
 * 組み立てている** (src/app/api/auth/...)。ドメインが増えてもそのまま動く。
 */
export const SITE_URL = process.env.SHIRYO_SITE_URL || 'http://localhost:3001';

/**
 * 名乗りと説明。**直書きしない。**
 *
 * この仕組みは他の機関でも使えるようにする方針なので、名前や説明が焼き込まれて
 * いると、配備した人が自分のものとして名乗れない。すべて環境変数で上書きできる
 * ようにし、既定はこの実装の名前にしておく (未設定でも動くように)。
 *
 * **この値が画面に出る名乗りの唯一の出どころ。** 以前はヘッダとフッタが
 * メッセージ辞書の `Common.title` を読んでいたため、`SHIRYO_SITE_NAME_JA` を
 * 設定しても画面の左上だけ元の名前のままになっていた。辞書側の `Common.title` は
 * 辞書の完全性のために残してあるが、名乗りとしては使わない。
 *
 * 既定は "Shirushi"（2026-11-16 に「注記スタジオ」/ "Anno Studio" から改めた）。**対象を史料に限らない汎用の注記・校訂環境**
 * であることを名前で示すため、2026-09-17 に「史料スタジオ」から改めた
 * (パッケージ名・リポジトリ名・ドメイン・D1 の名前はすべて `shiryo-studio` のまま)。
 */
export const SITE_CONFIG = {
  name: {
    ja: process.env.SHIRYO_SITE_NAME_JA || 'Shirushi',
    en: process.env.SHIRYO_SITE_NAME_EN || 'Shirushi',
  },
  description: {
    ja:
      process.env.SHIRYO_SITE_DESC_JA ||
      '画像 URL を登録し、ブラウザ内の AI が領域を提案し、人が確かめて直す注記・校訂環境。',
    en:
      process.env.SHIRYO_SITE_DESC_EN ||
      'Register image URLs, let in-browser AI propose regions, then verify and correct them together.',
  },
  url: SITE_URL,
} as const;

// OGP 画像は置いていない。ログインしないと何も見えない共同編集ツールで、
// SNS カードを整える意味が薄いため。必要になったら public/ に置いて
// openGraph.images を足す。

export const getMetadata = (locale: 'ja' | 'en') => {
  const title = SITE_CONFIG.name[locale];
  const description = SITE_CONFIG.description[locale];

  return {
    title: {
      default: title,
      template: `%s | ${title}`,
    },
    description,
    metadataBase: new URL(SITE_CONFIG.url),
    // 限定公開の作業環境なので、検索エンジンには載せない。
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      url: SITE_CONFIG.url,
      siteName: title,
      locale: locale === 'ja' ? 'ja_JP' : 'en_US',
      type: 'website',
    },
    alternates: {
      // localePrefix: 'as-needed' → 既定ロケール (ja) は接頭辞なしで配信される。
      languages: {
        ja: SITE_CONFIG.url,
        en: `${SITE_CONFIG.url}/en`,
        'x-default': SITE_CONFIG.url,
      },
    },
  };
};

export const getPageMetadata = (
  locale: 'ja' | 'en',
  page: { title: string; description?: string },
) => {
  const siteTitle = SITE_CONFIG.name[locale];
  const defaultDescription = SITE_CONFIG.description[locale];

  return {
    title: `${page.title} | ${siteTitle}`,
    description: page.description || defaultDescription,
    openGraph: {
      title: `${page.title} | ${siteTitle}`,
      description: page.description || defaultDescription,
    },
  };
};
