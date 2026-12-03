import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { DocMarkdown } from '@/components/DocMarkdown';
import { allNews, findNews } from '@/content/news';
import { Link } from '@/i18n/routing';
import '../../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * One notice (/news/<id>). **Shared by Next (page.tsx) and the SPA.**
 * The body is Markdown, drawn by the same renderer as the usage guide (DocMarkdown).
 * Below it: the neighbouring notices, so a reader can go on without returning to the list.
 */
export async function NewsItemPageBody({ id, locale }: { id: string; locale: string }) {
  const item = findNews(id);
  if (!item) notFound();
  const t = await getTranslations('Studio');
  const isJa = locale === 'ja';
  const text = isJa ? item.ja : item.en;

  const list = allNews();
  const i = list.findIndex((n) => n.id === item.id);
  const newer = i > 0 ? list[i - 1] : undefined;
  const older = i < list.length - 1 ? list[i + 1] : undefined;
  const titleOf = (n: (typeof list)[number]) => (isJa ? n.ja : n.en).title;

  return (
    <main className="kh kh-gen kn-page">
      <p className="kn-back">
        <Link href="/news" className="kh-sub">
          ← {t('newsPage.back')}
        </Link>
      </p>
      <article className="kh-card kn-article">
        <time dateTime={item.date}>{item.date}</time>
        <h1>{text.title}</h1>
        {text.body && (
          <div className="kn-body">
            <DocMarkdown markdown={text.body} />
          </div>
        )}
        {item.href && (
          <p className="kn-more">
            <a href={item.href} className="kh-sub">
              {t('newsPage.more')}
            </a>
          </p>
        )}
      </article>
      {(newer || older) && (
        <nav className="kn-nav" aria-label={t('newsPage.title')}>
          {older ? (
            <Link href={`/news/${older.id}`} className="kh-sub">
              ← {titleOf(older)}
            </Link>
          ) : (
            <span />
          )}
          {newer && (
            <Link href={`/news/${newer.id}`} className="kh-sub">
              {titleOf(newer)} →
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
