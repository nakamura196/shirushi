import { Link } from '@/i18n/routing';

export type ProjectSection = 'overview' | 'members' | 'settings';

/**
 * The segmented links at the top of a project's pages: overview / members / settings.
 * One screen = one thing you save, so members and each setting live on their own paths;
 * this nav is how you move between them. Same look as the site admin pages (.ka-nav).
 * Shared by Next and the SPA: no server imports.
 */
export function ProjectNav({
  projectId,
  active,
  showMembers,
  isOwner,
  labels,
}: {
  projectId: string;
  active: ProjectSection;
  showMembers: boolean;
  isOwner: boolean;
  labels: { label: string; overview: string; members: string; settings: string };
}) {
  const items: { key: ProjectSection; href: string; text: string }[] = [
    { key: 'overview', href: `/projects/${projectId}`, text: labels.overview },
    ...(showMembers ? [{ key: 'members' as const, href: `/projects/${projectId}/members`, text: labels.members }] : []),
    ...(isOwner ? [{ key: 'settings' as const, href: `/projects/${projectId}/settings`, text: labels.settings }] : []),
  ];
  // Only the overview: nothing to switch to.
  if (items.length < 2) return null;
  return (
    <div className="kp-navrow">
      <nav className="ka-nav" aria-label={labels.label}>
        {items.map((it) => (
          <Link key={it.key} href={it.href} aria-current={active === it.key ? 'page' : undefined}>
            {it.text}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** The nav's labels from the Studio translator. */
export function projectNavLabels(t: (key: string) => string) {
  return {
    label: t('pages.projectNav.label'),
    overview: t('pages.projectNav.overview'),
    members: t('pages.projectNav.members'),
    settings: t('pages.projectNav.settings'),
  };
}

/**
 * The frame of a project's sub-pages (members, settings): the nav, then the project name, the
 * optional back link, the page title and a short hint, then the content. Roomy admin look (.ka-*).
 */
export function ProjectPageShell({
  nav,
  projectTitle,
  title,
  intro,
  back,
  children,
}: {
  nav: React.ReactNode;
  projectTitle: string;
  title: string;
  intro?: string;
  back?: { href: string; text: string };
  children: React.ReactNode;
}) {
  return (
    <main className="kh kh-gen">
      <div className="ka">
        {nav}
        <header className="kp-head">
          {/* The back link sits above the title: a long hint would otherwise push it to a line of its own. */}
          {back && (
            <Link href={back.href} className="ka-back">
              {back.text}
            </Link>
          )}
          <p className="ka-intro kp-project">{projectTitle}</p>
          <h1>{title}</h1>
          {intro && <p className="ka-intro kp-intro">{intro}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}
