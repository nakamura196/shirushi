import { getTranslations } from 'next-intl/server';

import { allNews, newsExcerpt } from '@/content/news';
import { Link } from '@/i18n/routing';
import '../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * All notices, newest first (/news). **Shared by Next (page.tsx) and the SPA.**
 * The content is in the bundle (src/content/news.ts), so no API call: the page works signed out too.
 * The top page shows only the latest few and links here, as Kasane does.
 */
export async function NewsListPageBody({ locale }: { locale: string }) {
  const t = await getTranslations('Studio');
  const isJa = locale === 'ja';
  const items = allNews();

  return (
    <main className="kh kh-gen kn-page">
      <div className="kn-head">
        <h1>{t('newsPage.title')}</h1>
        <Link href="/" className="kh-sub">
          ← {t('newsPage.home')}
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="kh-note">{t('newsPage.empty')}</p>
      ) : (
        <ul className="kn-list">
          {items.map((n) => {
            const text = isJa ? n.ja : n.en;
            const excerpt = newsExcerpt(text.body);
            return (
              <li key={n.id}>
                <Link href={`/news/${n.id}`} className="kn-item">
                  <time dateTime={n.date}>{n.date}</time>
                  <b>{text.title}</b>
                  {excerpt && <span className="kn-excerpt">{excerpt}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
