/**
 * トップに出すお知らせ。一覧は /news、1 件ずつの詳細は /news/<id>（Kasane と同じ形）。
 *
 * **DB ではなくリポジトリのファイルに置く。** 書き手が少数で、頻度も月に数回だから。
 * 画面から編集できる方が便利に見えるが、そのためには表・API・編集画面・権限が要り、
 * 「お知らせを 1 行足す」ために保守する物が増える。ここなら履歴が git に残り、
 * 誤りも revert で戻せる。**書き手が増えたら DB に移す**（その時が来たら移せばよい）。
 *
 * 新しいものを配列の先頭に足す。日付は ISO (YYYY-MM-DD)。`id` は URL になるので、
 * 一度公開したら変えない（英小文字・数字・ハイフン）。`body` は Markdown（使い方のページと同じ描画）。
 * 最初の段落が一覧とトップの要約になる。
 */
export interface NewsItem {
  id: string;
  date: string;
  ja: { title: string; body?: string };
  en: { title: string; body?: string };
  /** 詳しい説明の行き先（あれば）。外部リンクにもできる */
  href?: string;
}

export const NEWS: NewsItem[] = [
  {
    id: 'renamed-shirushi',
    date: '2026-11-16',
    ja: {
      title: '名称を「Shirushi」に改め、アドレスを shirushi.ldas.jp に移しました',
      body: [
        '名称を「Anno Studio」から「Shirushi」に改め、アドレスを **shirushi.ldas.jp** に移しました。',
        '## 旧アドレスについて',
        '旧アドレス（anno-studio.ldas.jp・shiryo-studio.ldas.jp）は、新しいアドレスの同じページへ自動で転送されます。ブックマークやリンクは、そのまま使えます。',
        '## ログインについて',
        'ログインの状態はアドレスごとに保存されるため、新しいアドレスで一度だけログインし直してください。プロジェクトやデータは、そのまま残っています。',
        '## トップページ',
        'トップページのデザインを新しくしました。IIIF マニフェストの URL を貼り付けると、その資料をすぐに開けます。ほかの画面の色づかいも、新しいデザインにそろえました。',
      ].join('\n\n'),
    },
    en: {
      title: 'Renamed to Shirushi, now at shirushi.ldas.jp',
      body: [
        'Anno Studio is now called Shirushi, and has moved to **shirushi.ldas.jp**.',
        '## The old addresses',
        'The old addresses (anno-studio.ldas.jp, shiryo-studio.ldas.jp) forward to the same page at the new address. Bookmarks and links keep working.',
        '## Signing in',
        'Sign-in is kept per address, so please sign in once more at the new address. Your projects and data are unchanged.',
        '## The top page',
        'The top page has a new design: paste a IIIF manifest URL to open it right away. The other pages now use the same colours.',
      ].join('\n\n'),
    },
  },
];

/** すべて、新しい順。日付が同じなら書いた順を保つ。 */
export const allNews = (): NewsItem[] =>
  [...NEWS].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

/** 新しい順に上から `n` 件。 */
export const latestNews = (n: number): NewsItem[] => allNews().slice(0, n);

export const findNews = (id: string): NewsItem | undefined => NEWS.find((n) => n.id === id);

/** 本文の最初の段落を、記号を外した 1 行にする（一覧・トップの要約）。見出し・表・リストは飛ばす。 */
export function newsExcerpt(body: string | undefined): string {
  if (!body) return '';
  const para = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !/^(#|[-*+] |\d+\. |\||>|```)/.test(p));
  if (!para) return '';
  return para
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}
