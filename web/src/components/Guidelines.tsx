import { parseMarkdown, type Inline } from '@/domain/markdown';

/**
 * プロジェクトの作業方針を描く（Scripto の guidelines に相当）。
 *
 * **本文は招待された人が書いたもの**なので、生の HTML は一切通さない。
 * `parseMarkdown` が返すのは構造で、ここで React 要素に組み立てる
 * （`dangerouslySetInnerHTML` を使わない ＝ タグとして評価される経路が無い）。
 *
 * 専用のページ（/projects/[id]/guidelines）で読ませる。プロジェクトのトップに
 * 全文を開いて置くと、何度も来る人には史料の一覧を押し下げるだけになるので、
 * トップと作業画面からはリンクだけを張る。
 * `bare` はページの見出しを呼び出し側が持つとき用で、枠と見出しを描かない。
 */
export function Guidelines({
  markdown,
  title,
  emptyHint,
  bare = false,
}: {
  markdown: string;
  title: string;
  emptyHint?: string;
  bare?: boolean;
}) {
  const blocks = parseMarkdown(markdown);
  if (blocks.length === 0) {
    return emptyHint ? (
      <p className="text-sm text-neutral-500 dark:text-neutral-400">{emptyHint}</p>
    ) : null;
  }

  const body = (
    <div
      className={`${bare ? '' : 'mt-3 '}space-y-3 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300`}
    >
      {blocks.map((b, i) => {
        if (b.t === 'h') {
          const size = b.level === 1 ? 'text-base' : 'text-sm';
          return (
            <p key={i} className={`${size} font-semibold text-neutral-900 dark:text-neutral-100`}>
              <Spans spans={b.spans} />
            </p>
          );
        }
        if (b.t === 'quote') {
          return (
            <blockquote
              key={i}
              className="border-l-2 border-neutral-300 pl-3 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
            >
              <Spans spans={b.spans} />
            </blockquote>
          );
        }
        if (b.t === 'pre') {
          // 図や手順はそのまま見せる。折り返すと矢印で描いた流れ図が崩れるので、
          // 横スクロールに逃がす。
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-md bg-neutral-100 p-3 font-mono text-xs leading-relaxed dark:bg-neutral-900"
            >
              {b.text}
            </pre>
          );
        }
        if (b.t === 'list') {
          const Tag = b.ordered ? 'ol' : 'ul';
          return (
            <Tag key={i} className={`ml-5 space-y-1 ${b.ordered ? 'list-decimal' : 'list-disc'}`}>
              {b.items.map((item, j) => (
                <li key={j}>
                  <Spans spans={item} />
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={i}>
            <Spans spans={b.spans} />
          </p>
        );
      })}
    </div>
  );

  if (bare) return body;
  return (
    <section className="rounded-lg border border-brand-100 bg-brand-50/60 p-4 dark:border-neutral-800 dark:bg-neutral-900/60">
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{title}</h2>
      {body}
    </section>
  );
}

function Spans({ spans }: { spans: Inline[] }) {
  return (
    <>
      {spans.map((s, i) => {
        if (s.t === 'strong') return <strong key={i}>{s.v}</strong>;
        if (s.t === 'code')
          return (
            <code
              key={i}
              className="rounded bg-neutral-200/70 px-1 py-0.5 font-mono text-[0.9em] dark:bg-neutral-800"
            >
              {s.v}
            </code>
          );
        if (s.t === 'link')
          return (
            // 外部リンクなので rel を付ける（開いた先から元のタブを触られないように）
            <a
              key={i}
              href={s.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-600 underline hover:text-brand-700"
            >
              {s.v}
            </a>
          );
        return <span key={i}>{s.v}</span>;
      })}
    </>
  );
}
