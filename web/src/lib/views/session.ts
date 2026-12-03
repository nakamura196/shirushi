/**
 * Who is signed in, for the shared header and the login page.
 * **Header.tsx, login/page.tsx and GET /api/ui/session call the same function.**
 *
 * Anonymous is a normal answer (`user: null`), not an error.
 */

import { emailLoginEnabled } from '@/auth/firebase';
import type { Repository, User } from '@/storage/types';

export interface SessionView {
  user: Pick<User, 'id' | 'name' | 'email' | 'picture' | 'isAdmin'> | null;
  /** Unread notifications over all projects (0 when signed out). */
  unread: number;
  emailLoginEnabled: boolean;
}

/**
 * 未読通知の合計。通知は全画面に出るヘッダで数だけ見せる。
 * DB に触れない時 (D1 バインディングの無いローカル `next start` など) は 0 を返す。
 * **バッジのためにヘッダが落ちると全画面が落ちる**ので、ここだけは握り潰してよい。
 */
async function unreadTotal(user: User | null, getRepo: () => Promise<Repository>): Promise<number> {
  if (!user) return 0;
  try {
    const rows = await (await getRepo()).countUnreadByProject(user.id);
    return rows.reduce((n, r) => n + r.unread, 0);
  } catch {
    return 0;
  }
}

export async function sessionView(user: User | null, getRepo: () => Promise<Repository>): Promise<SessionView> {
  return {
    user: user ? { id: user.id, name: user.name, email: user.email, picture: user.picture, isAdmin: user.isAdmin } : null,
    unread: await unreadTotal(user, getRepo),
    emailLoginEnabled: emailLoginEnabled(),
  };
}
