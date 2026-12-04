import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import type { ProjectView } from '@/lib/views/project';
import type { SearchParams } from '@/lib/page-body';
import { MembersPanel } from '../MembersPanel';
import { ProjectNav, ProjectPageShell, projectNavLabels } from '../ProjectNav';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * /projects/{id}/members: who is in the project, and (for the owner) inviting and changing roles.
 * Shown to the same people who saw the members panel on the project page (viewer.seesMembers);
 * anyone else gets the not-found page. Loads the project view (GET /api/ui/projects/{id}?view=all).
 */
export async function MembersPageBody({ view, locale }: { view: ProjectView; locale: string; searchParams: SearchParams }) {
  if (view.kind !== 'list' || !view.viewer.seesMembers) notFound();
  const t = await getTranslations('Studio');
  const { project, viewer } = view;
  const id = project.id;
  return (
    <ProjectPageShell
      nav={
        <ProjectNav
          projectId={id}
          active="members"
          showMembers
          isOwner={viewer.isOwner}
          labels={projectNavLabels(t as never)}
        />
      }
      projectTitle={project.title}
      title={t('project.members')}
      intro={viewer.isOwner ? t('pages.membersPage.introOwner') : t('pages.membersPage.intro')}
    >
      <section className="kh-card kh-panel">
        <MembersPanel
          bare
          projectId={id}
          ownerId={project.ownerId}
          initialMembers={view.members}
          initialInvites={view.invites}
          isOwner={viewer.isOwner}
          myId={view.myId}
          leftHref={`/${locale}/projects`}
          labels={{
            invite: t('project.invite'),
            inviteHint: t('project.inviteHint'),
            inviting: t('project.inviting'),
            revoke: t('project.revoke'),
            remove: t('project.remove'),
            leave: t('project.leave'),
            leaveConfirm: t('project.leaveConfirm'),
            role: t('project.role'),
            roles: t.raw('projects.roles') as Record<string, string>,
          }}
        />
      </section>
    </ProjectPageShell>
  );
}
