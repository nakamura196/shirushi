'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/client';
import type { Invite, Member, Role } from '@/storage/types';

export function MembersPanel({
  projectId,
  ownerId,
  initialMembers,
  initialInvites,
  isOwner,
  myId = null,
  leftHref,
  labels,
  bare = false,
}: {
  projectId: string;
  ownerId: string;
  initialMembers: Member[];
  initialInvites: Invite[];
  isOwner: boolean;
  /** The signed-in viewer's id; their own row gets a "leave" button (non-owners only). */
  myId?: string | null;
  /** Where to go after leaving (the project list). */
  leftHref?: string;
  /** 外側の枠を描かない (呼び出し側が card の中に入れるとき) */
  bare?: boolean;
  labels: {
    invite: string;
    inviteHint: string;
    inviting: string;
    revoke: string;
    remove: string;
    leave?: string;
    leaveConfirm?: string;
    role: string;
    /** 役割の日本語表記。内部の値 (editor 等) をそのまま出さないため。 */
    roles: Record<string, string>;
  };
}) {
  const [members, setMembers] = useState(initialMembers);
  const [invites, setInvites] = useState(initialInvites);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [error, setError] = useState<string | null>(null);

  const run = async <T,>(fn: () => Promise<T>, apply: (r: T) => void) => {
    setError(null);
    try {
      apply(await fn());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失敗しました');
    }
  };

  const cell = 'px-3 py-2 text-sm';

  return (
    <div className={bare ? '' : 'mt-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800'}>
      <table className="w-full">
        <tbody>
          {members.map((m) => (
            <tr key={m.userId} className="border-b border-neutral-100 dark:border-neutral-800">
              <td className={cell}>
                <div className="font-medium text-neutral-900 dark:text-neutral-100">{m.name}</div>
                <div className="text-xs text-neutral-500">{m.email}</div>
              </td>
              <td className={cell}>
                {isOwner && m.userId !== ownerId ? (
                  <select
                    value={m.role}
                    onChange={(e) =>
                      void run(
                        () =>
                          api.post<{ members: Member[] }>(`/projects/${projectId}/members`, {
                            userId: m.userId,
                            role: e.target.value,
                          }),
                        (r) => setMembers(r.members),
                      )
                    }
                    className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    <option value="editor">{labels.roles.editor}</option>
                    <option value="reviewer">{labels.roles.reviewer}</option>
                    <option value="viewer">{labels.roles.viewer}</option>
                    <option value="owner">{labels.roles.owner}</option>
                  </select>
                ) : (
                  <span className="text-neutral-500">{labels.roles[m.role] ?? m.role}</span>
                )}
              </td>
              <td className={`${cell} text-right`}>
                {isOwner && m.userId !== ownerId && (
                  <button
                    type="button"
                    onClick={() =>
                      void run(
                        () =>
                          api.del<{ members: Member[] }>(
                            `/projects/${projectId}/members?userId=${encodeURIComponent(m.userId)}`,
                          ),
                        (r) => setMembers(r.members),
                      )
                    }
                    className="text-sm text-red-600 hover:underline dark:text-red-400"
                  >
                    {labels.remove}
                  </button>
                )}
                {!isOwner && myId !== null && m.userId === myId && m.userId !== ownerId && labels.leave && (
                  <button
                    type="button"
                    onClick={() => {
                      if (labels.leaveConfirm && !window.confirm(labels.leaveConfirm)) return;
                      void run(
                        () =>
                          api.del<{ members: Member[] }>(
                            `/projects/${projectId}/members?userId=${encodeURIComponent(m.userId)}`,
                          ),
                        () => {
                          if (leftHref) window.location.assign(leftHref);
                        },
                      );
                    }}
                    className="text-sm text-red-600 hover:underline dark:text-red-400"
                  >
                    {labels.leave}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {invites.length > 0 && (
        <>
          <h3 className="mt-5 text-sm font-semibold text-neutral-700 dark:text-neutral-300">
            {labels.inviting}
          </h3>
          <ul className="mt-2 space-y-1">
            {invites.map((iv) => (
              <li key={iv.email} className="flex items-center gap-3 text-sm">
                <span className="text-neutral-600 dark:text-neutral-400">{iv.email}</span>
                <span className="text-xs text-neutral-500">{labels.roles[iv.role] ?? iv.role}</span>
                <button
                  type="button"
                  onClick={() =>
                    void run(
                      () =>
                        api.del<{ invites: Invite[] }>(
                          `/projects/${projectId}/members?email=${encodeURIComponent(iv.email)}`,
                        ),
                      (r) => setInvites(r.invites),
                    )
                  }
                  className="text-xs text-red-600 hover:underline dark:text-red-400"
                >
                  {labels.revoke}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {isOwner && (
        <div className="mt-6">
          <label className="block text-sm text-neutral-600 dark:text-neutral-400">
            {labels.invite}
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.ac.jp"
              className="min-w-48 flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            >
              <option value="editor">{labels.roles.editor}</option>
              <option value="reviewer">{labels.roles.reviewer}</option>
              <option value="viewer">{labels.roles.viewer}</option>
            </select>
            <button
              type="button"
              disabled={!email.includes('@')}
              onClick={() =>
                void run(
                  () =>
                    api.post<{ invites: Invite[] }>(`/projects/${projectId}/members`, {
                      email,
                      role,
                    }),
                  (r) => {
                    setInvites(r.invites);
                    setEmail('');
                  },
                )
              }
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {labels.invite}
            </button>
          </div>
          <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{labels.inviteHint}</p>
        </div>
      )}

      {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
