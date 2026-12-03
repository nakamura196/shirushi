import { getTranslations } from 'next-intl/server';

import { WorkflowDiagram } from '@/components/WorkflowDiagram';
import { newsExcerpt } from '@/content/news';
import type { HomeView } from '@/lib/home-view';
import type { SearchParams } from '@/lib/page-body';
import { getPathname, Link } from '@/i18n/routing';
import './projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';
import './landing.css';

/**
 * The top page. **Signed-in users see the same landing**, so there is one place that says what the
 * tool is and what changed recently; work is entered from the links inside.
 *
 * Layout (2026-11-16, after theseusviewer.org): a full-width dark stage with one input in the
 * middle, then the public projects as cards, then what the tool promises and how work flows.
 * The input is a real entry point, not decoration: it opens a IIIF manifest through /open
 * (the same URL shape anno used), which asks to sign in when needed.
 */
export async function HomePageBody({
  view,
  locale,
  searchParams: sp,
  emailLoginEnabled,
}: {
  view: HomeView;
  locale: string;
  searchParams: SearchParams;
  /** From emailLoginEnabled() under Next, from GET /api/ui/session in the SPA. */
  emailLoginEnabled: boolean;
}) {
  const [t, tCommon] = await Promise.all([getTranslations('Studio'), getTranslations('Common')]);
  const { user, news, publicProjects } = view;
  const loginError = sp.login_error !== undefined;
  const isJa = locale === 'ja';

  const cards = [
    { title: t('landing.noImageTitle'), body: t('landing.noImageBody') },
    { title: t('landing.rejectTitle'), body: t('landing.rejectBody') },
    { title: t('landing.trainTitle'), body: t('landing.trainBody') },
  ];

  return (
    <main className="kh kh-gen kl-home">
      <section className="kl-stage">
        <div className="kl-stage-bg" aria-hidden="true">
          <img src="/landing/hero.jpg" alt="" width={560} height={825} />
        </div>
        <div className="kl-stage-in">
          <h1>{tCommon('title')}</h1>
          <p className="kl-tag">{tCommon('description')}</p>

          {/* GET /open?manifest=<url>: the same entry anno's links use. */}
          <form className="kl-open" action={getPathname({ href: '/open', locale })} method="get">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="m20 20-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <label htmlFor="kl-manifest" className="vh">
              {t('landing.openLabel')}
            </label>
            <input
              id="kl-manifest"
              name="manifest"
              type="url"
              required
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('landing.openPlaceholder')}
            />
            <button type="submit">{t('landing.openButton')}</button>
          </form>

          {loginError && (
            <p className="kl-error" role="alert">
              {sp.login_error === 'domain' ? t('login.error.domain') : t('landing.loginError')}
            </p>
          )}

          <div className="kl-chips">
            {user ? (
              <Link href="/projects" className="kl-chip is-main">
                {t('landing.toProjects')}
              </Link>
            ) : (
              <>
                <a href="/api/auth/google/start" className="kl-chip is-main">
                  {t('landing.start')}
                </a>
                {emailLoginEnabled && (
                  <Link href="/login" className="kl-chip">
                    {t('login.emailInstead')}
                  </Link>
                )}
              </>
            )}
            {/* Read inside the app: the repository is private, so GitHub docs could not be opened. */}
            <Link href="/docs/usage" className="kl-chip">
              {t('landing.usage')}
            </Link>
          </div>
        </div>
        <p className="kl-stage-credit">{t('landing.credit')}</p>
      </section>

      {/* Public projects can be read without signing in (2026-09 persona review S-12). */}
      {publicProjects.length > 0 && (
        <section className="kl-sec">
          <div className="kl-sec-head">
            <h2>{t('landing.publicProjects')}</h2>
            <p className="kh-note">{t('landing.publicProjectsNote')}</p>
          </div>
          <ul className="kl-cards">
            {publicProjects.map((p) => (
              <li key={p.id}>
                <Link href={`/projects/${p.id}`} className="kl-pcard">
                  <span className="kl-pcard-mark" style={{ ['--h' as string]: hue(p.id) }} aria-hidden="true">
                    {Array.from(p.title.trim())[0] ?? '?'}
                  </span>
                  <span className="kl-pcard-body">
                    <b>{p.title}</b>
                    <small>
                      {p.nCanvases} {t('projects.canvases')}
                    </small>
                    {p.description && <span className="kl-pcard-desc">{p.description}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="kl-sec kl-show">
        {/* The sample: box positions match docs/design/normal-pages-ba/build.py (after_top). */}
        <figure className="kl-fig">
          <div className="kl-demo">
            <img src="/landing/hero.jpg" alt={t('landing.heroAlt')} width={560} height={825} />
            <i className="kl-box is-fixed" style={{ left: '70%', top: '3%', width: '23%', height: '22%' }}>
              <em>{t('landing.boxChar')}</em>
            </i>
            <i className="kl-box auto" style={{ left: '28%', top: '40%', width: '47%', height: '42%' }}>
              <em>{t('landing.boxPerson')}</em>
            </i>
            <i className="kl-box rejected" style={{ left: '10%', top: '70%', width: '17%', height: '23%' }}>
              <em>{t('landing.boxRejected')}</em>
            </i>
            <span className="kh-seal kl-demo-seal">{t('pages.seal')}</span>
          </div>
          <figcaption>
            <span>
              <i className="auto" />
              {t('landing.legendAuto')}
            </span>
            <span>
              <i className="is-fixed" />
              {t('landing.legendFixed')}
            </span>
            <span>
              <i className="rejected" />
              {t('landing.legendRejected')}
            </span>
          </figcaption>
        </figure>
        <div>
          <p className="kl-lead">{t('landing.lead')}</p>
          <ul className="kl-promise">
            {cards.map((c) => (
              <li key={c.title}>
                <h3>{c.title}</h3>
                <p>{c.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <WorkflowDiagram />

      {news.length > 0 && (
        <section className="kl-sec">
          <div className="kl-sec-head">
            <h2>{t('landing.news')}</h2>
            <Link href="/news" className="kh-sub kl-sec-more">
              {t('newsPage.all')} →
            </Link>
          </div>
          {/* Titles and the first paragraph only; the full text is on /news/<id>, as in Kasane. */}
          <ul className="kn-list">
            {news.map((n) => {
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
        </section>
      )}
    </main>
  );
}

/** A stable hue per project within the UTokyo Blue range (198-214; #096fbe is 206), so each card keeps its colour. */
function hue(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return String(198 + (h % 17));
}
