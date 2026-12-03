import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * `docs/*.md` を描く。
 *
 * ## なぜ `Guidelines` と分けるのか
 *
 * `Guidelines` の自前 Markdown は、**招待された人が書いた本文**を安全に出すために
 * 記法をわざと絞ってある（表・入れ子の箇条書き・区切り線を扱わない）。
 * いっぽう docs は**リポジトリで書いた信用できる文書**で、表を多用する。
 * 同じ描画で済ませていたため、表が `| 層 | … |---|` の文字列のまま出ていた。
 *
 * そこで docs だけ react-markdown + remark-gfm（表などの GitHub 記法）で描く。
 * react-markdown は生の HTML を既定で通さない（rehype-raw を足していない）。
 */
export function DocMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="prose prose-sm prose-neutral max-w-none dark:prose-invert prose-table:block prose-table:overflow-x-auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            // 外部リンクだけ生かす。docs 同士の相対リンク（COLLABORATION.md など）は
            // アプリに載っていない文書を指すので、押しても開けない。文字だけ残す。
            if (href && /^https?:\/\//i.test(href)) {
              return (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              );
            }
            return <span>{children}</span>;
          },
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
