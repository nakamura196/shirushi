import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { Link } from '@/i18n/routing';
import type { ProjectView } from '@/lib/views/project';
import type { SearchParams } from '@/lib/page-body';
import { ProjectNav, ProjectPageShell, projectNavLabels } from '../ProjectNav';
import { sectionSummary, sectionTitle, sectionsFor } from './sections';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * /projects/{id}/settings: the list of the project's settings, one card each with its current
 * value, linking to that setting's own page. Owner only (anyone else gets the not-found page).
 * Loads the project view (GET /api/ui/projects/{id}?view=all).
 */
export async function SettingsPageBody({ view }: { view: ProjectView; locale: string; searchParams: SearchParams }) {
  if (view.kind !== 'list' || !view.viewer.isOwner) notFound();
  const t = await getTranslations('Studio');
  const id = view.project.id;
  return (
    <ProjectPageShell
      nav={
        <ProjectNav
          projectId={id}
          active="settings"
          showMembers={view.viewer.seesMembers}
          isOwner
          labels={projectNavLabels(t as never)}
        />
      }
      projectTitle={view.project.title}
      title={t('pages.settings.title')}
      intro={t('pages.settings.intro')}
    >
      <ul className="kp-cards">
        {sectionsFor(view).map((s) => (
          <li key={s}>
            <Link href={`/projects/${id}/settings/${s}`} className="kp-card">
              <span className="kp-card-title">{sectionTitle(t, s)}</span>
              <span className="kp-card-value">{sectionSummary(t, s, view)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </ProjectPageShell>
  );
}
