import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import type { AdminProjectsView, AdminUsersView } from '@/lib/views/admin-overview';
import { AdminProjects } from './AdminProjects';
import type { AdminLabels } from './AdminTable';
import { AdminUsers } from './AdminUsers';
import '../projects/[id]/koui/koui-home.css';
import '@/components/studio/studio-pages.css';

type Tab = 'projects' | 'users';

async function labelsFor(days: number): Promise<{ labels: AdminLabels; t: Awaited<ReturnType<typeof getTranslations>> }> {
  const t = await getTranslations('Studio');
  const labels: AdminLabels = {
    filter: t('admin.filter'),
    filterUsers: t('admin.filterUsers'),
    showPersonal: t('admin.showPersonal'),
    personal: t('admin.personal'),
    private: t('projects.private'),
    public: t('projects.public'),
    none: t('admin.none'),
    estimateNote: t('admin.estimateNote'),
    imagesNote: t('admin.imagesNote'),
    unnamed: t('admin.unnamed'),
    empty: t('admin.empty'),
    roles: t.raw('projects.roles') as Record<string, string>,
    cols: { ...(t.raw('admin.cols') as Record<string, string>), recent: t('admin.cols.recent', { days }) },
    stats: { ...(t.raw('admin.stats') as Record<string, string>), activeUsers: t('admin.stats.activeUsers', { days }) },
  };
  return { labels, t };
}

/** Title, intro and the two section links (each section is its own path). */
function Shell({ t, active, children }: { t: Awaited<ReturnType<typeof getTranslations>>; active: Tab; children: React.ReactNode }) {
  return (
    <main className="kh kh-gen kh-fluid">
      <div className="ka">
        <header className="ka-head">
          <div>
            <h1>{t('admin.title')}</h1>
            <p className="ka-intro">{t('admin.intro')}</p>
          </div>
          <Link href="/projects" className="ka-back">
            {t('admin.back')}
          </Link>
        </header>
        <nav className="ka-nav" aria-label={t('admin.title')}>
          {(['projects', 'users'] as const).map((id) => (
            <Link key={id} href={`/admin/${id}`} aria-current={active === id ? 'page' : undefined}>
              {id === 'projects' ? t('admin.tabProjects') : t('admin.tabUsers')}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </main>
  );
}

/** /admin/projects: every project. Read only; rows link to the project. Site admins only (the API answers 404 otherwise). */
export async function AdminProjectsPageBody({ view }: { view: AdminProjectsView; locale: string }) {
  const { labels, t } = await labelsFor(0);
  return (
    <Shell t={t} active="projects">
      <AdminProjects view={view} labels={labels} />
    </Shell>
  );
}

/** /admin/users: every user, their projects and last activity. Site admins only. */
export async function AdminUsersPageBody({ view }: { view: AdminUsersView; locale: string }) {
  const { labels, t } = await labelsFor(view.days);
  return (
    <Shell t={t} active="users">
      <AdminUsers view={view} labels={labels} />
    </Shell>
  );
}
