import { getTranslations } from 'next-intl/server';

import { LocalDateTime } from '@/components/LocalDateTime';
import type { ProjectList } from '@/lib/projects-view';
import { ACTIVITY_KINDS, type ProjectLastActivity, type User } from '@/storage/types';
import { Link } from '@/i18n/routing';
import { NewProjectForm } from './NewProjectForm';
import { iiifSmall } from './[id]/koui/KouiSource';
import './[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * プロジェクトの一覧。札ごとに代表の画像と承認の進み具合を出し、開かなくても進み具合が分かるようにする。
 * 新規作成の欄は一覧の最後の点線の枠。見た目は docs/design/normal-pages-ba/。
 */
export async function ProjectsPageBody({
  view,
  user,
}: {
  view: ProjectList;
  locale: string;
  /** The viewer (from GET /api/ui/session in the SPA). */
  user: Pick<User, 'name' | 'email' | 'isAdmin'>;
}) {
  const t = await getTranslations('Studio');
  const { projects } = view;
  const kindLabel = (k: string) =>
    (ACTIVITY_KINDS as readonly string[]).includes(k) ? t(`review.kind.${k}` as never) : k;
  const roles = t.raw('projects.roles') as Record<string, string>;
  const unreadTotal = projects.reduce((a, p) => a + p.unread, 0);

  const lastLine = (a: ProjectLastActivity | null, canWork: boolean) => (
    <span className="kp-last">
      {a ? (
        <>
          <LocalDateTime iso={a.at} /> {t('pages.list.lastBy', { who: a.userName || '—', kind: kindLabel(a.kind) })}
          {a.canvasLabel ? ` (${a.canvasLabel})` : ''}
        </>
      ) : (
        t(canWork ? 'pages.list.noActivityFirst' : 'projects.noActivity')
      )}
    </span>
  );
  const thumb = (url: string | null) => (
    <span className="kp-th">{url && <img src={iiifSmall(url)} alt="" loading="lazy" />}</span>
  );

  return (
    <main className="kh kh-gen">
      <div className="kp-head">
        <h1>{t('projects.title')}</h1>
        <p className="kh-desc">
          {t('pages.list.hello', { name: user.name || user.email })}
          {unreadTotal > 0 && ` ${t('pages.list.unreadSum', { n: unreadTotal })}`}
        </p>
      </div>

      {projects.length === 0 && <p className="kh-note">{t('projects.empty')}</p>}

      <ul className="kp-grid">
        {projects.map((p) => {
          const pct = p.nCanvases ? (100 * p.nApproved) / p.nCanvases : 0;
          return (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`} className="kp-card">
                {thumb(p.coverUrl)}
                <span className="kp-body">
                  <span className="kp-top">
                    <b className="kp-title">{p.title}</b>
                    {p.unread > 0 && (
                      <span className="kp-unread" title={t('header.unread', { n: p.unread })}>
                        {p.unread > 99 ? '99+' : p.unread}
                      </span>
                    )}
                    {p.visibility === 'public' && <span className="kp-tag">{t('projects.public')}</span>}
                  </span>
                  <span className="kh-bar">
                    <i className="ok" style={{ width: `${pct}%` }} />
                  </span>
                  <span className="kp-line">
                    {t('pages.list.approvedLine', {
                      approved: p.nApproved.toLocaleString(),
                      total: p.nCanvases.toLocaleString(),
                      canvases: t('projects.canvases'),
                      chars: p.nChars.toLocaleString(),
                      charWord: t('projects.chars'),
                      role: roles[p.role] ?? p.role,
                    })}
                  </span>
                  {lastLine(p.lastActivity, p.role !== 'viewer')}
                  <span className="kp-cta">
                    {p.role === 'viewer' || (p.nCanvases > 0 && p.nApproved >= p.nCanvases)
                      ? t('pages.list.ctaOpen')
                      : p.lastActivity
                        ? t('pages.list.ctaContinue')
                        : t('pages.list.ctaStart')}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
        <li className="kp-new">
          <NewProjectForm
            labels={{
              placeholder: t('projects.newPlaceholder'),
              create: t('projects.create'),
              title: t('pages.list.newTitle'),
              note: t('pages.list.newNote'),
              nameLabel: t('pages.list.newNameLabel'),
              failed: t('pages.list.createFailed'),
            }}
          />
        </li>
      </ul>

      {user.isAdmin && (
        <p className="kh-note">
          <Link href="/admin/projects">{t('admin.link')}</Link>
        </p>
      )}
    </main>
  );
}
