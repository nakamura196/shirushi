import { notFound } from 'next/navigation';

import { DocMarkdown } from '@/components/DocMarkdown';
import { findDoc } from '@/content/docs.generated';
import { Link } from '@/i18n/routing';
import '../../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * `docs/*.md` をアプリの中で読ませる。**Next (page.tsx) と SPA で共通。**
 *
 * **リンクで GitHub へ飛ばしていたが、リポジトリが private なので誰も開けなかった。**
 * 参加者に読ませたい文書を、参加者が読めない場所に置いていたことになる。
 * 中身はビルド時に埋め込む（Workers には実行時にファイルを読む手段が無い）。
 * 正本は `docs/*.md` のままなので、docs を直せばここも変わる。
 *
 * SPA の配備では、同じ中身を静的な HTML にも書き出す (scripts/build-static-docs.mjs)。
 * JavaScript が動かなくても読め、動けば SPA がこの部品で描き直す (ヘッダのログイン状態が出る)。
 *
 * 描画は `DocMarkdown`（表を含む GitHub 記法）。作業方針の `Guidelines` は
 * 記法を絞った自前の Markdown で、表が描けなかったので分けた。
 * 文書が増えたら `scripts/build-docs.mjs` の `DOCS` に 1 行足すだけでここに出る。
 */
export function DocPageBody({ slug, locale }: { slug: string; locale: string }) {
  const doc = findDoc(slug);
  if (!doc) notFound();

  const title = locale === 'ja' ? doc.ja : doc.en;

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{title}</h1>
        <Link href="/" className="text-sm text-neutral-500 hover:underline dark:text-neutral-400">
          ← {locale === 'ja' ? 'トップへ' : 'Home'}
        </Link>
      </div>
      <div className="mt-6">
        <DocMarkdown markdown={doc.body} />
      </div>
      <p className="mt-8 text-xs text-neutral-400 dark:text-neutral-500">{doc.file}</p>
    </main>
    </div>
  );
}
