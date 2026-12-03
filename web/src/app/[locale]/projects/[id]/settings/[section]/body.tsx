import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import type { ProjectView } from '@/lib/views/project';
import type { SearchParams } from '@/lib/page-body';
import { ProjectNav, ProjectPageShell, projectNavLabels } from '../../ProjectNav';
import { isSettingsSection, sectionPage, sectionTitle, sectionsFor } from '../sections';
import '../../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * /projects/{id}/settings/{section}: one setting, one settings component (one thing to save).
 * Owner only; an unknown section, or facets on a project with nothing to filter by, is not found.
 * Loads the project view (GET /api/ui/projects/{id}?view=all).
 */
export async function SettingsSectionPageBody({
  view,
  section,
}: {
  view: ProjectView;
  section: string;
  locale: string;
  searchParams: SearchParams;
}) {
  if (view.kind !== 'list' || !view.viewer.isOwner) notFound();
  if (!isSettingsSection(section) || !sectionsFor(view).includes(section)) notFound();
  const t = await getTranslations('Studio');
  const id = view.project.id;
  const { hint, body } = sectionPage(t, section, view);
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
      title={sectionTitle(t, section)}
      intro={hint}
      back={{ href: `/projects/${id}/settings`, text: t('pages.settings.title') }}
    >
      <section className="kh-card kp-setting">{body}</section>
    </ProjectPageShell>
  );
}
