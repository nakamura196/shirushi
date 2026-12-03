/**
 * What every page view (lib/views/*) is given: the project, the viewer and their role.
 *
 * Both callers already have it: the Next page from `requireProject` / `requireCanvas` (auth/index.ts),
 * the API from `requireProjectRole` / `requireCanvasRole` (lib/api-core.ts). The access check itself
 * happens there, before a view is built; a view only reads.
 *
 * Plan: docs/design/vite-spa-migration.md, step C.
 */

import { canSeeMembers } from '@/domain/access';
import { canEditRole, canReviewRole, type Project, type Repository, type Role, type User } from '@/storage/types';

export interface ViewAccess {
  repo: Repository;
  user: User | null;
  project: Project;
  role: Role | null;
}

/** What the viewer may do. Sent with every view so the page decides its buttons from one place. */
export interface ViewerFlags {
  role: Role | null;
  canEdit: boolean;
  canReview: boolean;
  isOwner: boolean;
  /** Members and site admins see worker names (lib/worker-names.ts). */
  seesMembers: boolean;
}

export function viewerFlags(a: Pick<ViewAccess, 'user' | 'role'>): ViewerFlags {
  return {
    role: a.role,
    canEdit: canEditRole(a.role),
    canReview: canReviewRole(a.role),
    isOwner: a.role === 'owner',
    seesMembers: canSeeMembers(a.role, a.user?.isAdmin),
  };
}
