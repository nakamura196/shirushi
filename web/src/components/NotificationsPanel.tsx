'use client';

/**
 * 通知 (docs/COLLABORATION.md §5-5)。
 *
 * **自分が関わったコマへの、他の人の動き**だけを出す。プロジェクトの全履歴は
 * 別に「履歴」があるので、ここまで流すと通知の意味が消える。
 *
 * 既読は「どこまで読んだか」の時刻 1 つで持つ。個別に既読を付けないのは、
 * 通知そのものを行として持っていないため (activity と comments から導いている)。
 */

import { useEffect, useState } from 'react';

import { Link } from '@/i18n/routing';
import { api } from '@/lib/client';
import type { Notification } from '@/storage/types';

import { groupNotifications } from './notificationGroups';

export interface NotificationsLabels {
  title: string;
  empty: string;
  markRead: string;
  unread: string;
  loading: string;
  /** activity の種類名 (review.kind.*) と、コメント用の 2 つ */
  what: Record<string, string>;
}

export function NotificationsPanel({
  projectId,
  labels,
}: {
  projectId: string;
  labels: NotificationsLabels;
}) {
  const [items, setItems] = useState<Notification[] | null>(null);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const r = await api.get<{ notifications: Notification[]; unread: number }>(
          `/projects/${projectId}/notifications?limit=30`,
        );
        if (alive) {
          setItems(r.notifications);
          setUnread(r.unread);
        }
      } catch {
        if (alive) setItems([]);
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [projectId]);

  const markRead = async () => {
    await api.post(`/projects/${projectId}/notifications`, {});
    setUnread(0);
    setItems((prev) => (prev ?? []).map((n) => ({ ...n, unread: false })));
  };

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-baseline gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
          {labels.title}
          {unread > 0 && (
            <span className="rounded-full bg-brand-700 px-2 py-0.5 text-xs text-white">
              {unread} {labels.unread}
            </span>
          )}
        </h2>
        {unread > 0 && (
          <button
            type="button"
            onClick={markRead}
            className="text-xs text-neutral-500 hover:underline dark:text-neutral-400"
          >
            {labels.markRead}
          </button>
        )}
      </div>

      {items === null ? (
        <p className="mt-3 text-sm text-neutral-500">{labels.loading}</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
      ) : (
        <ul className="mt-3 space-y-1">
          {groupNotifications(items).map((g) => (
            <li key={g.key}>
              <Link
                href={`/canvases/${g.canvasId}`}
                className={`block rounded-md border px-2 py-1.5 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900 ${
                  g.unread
                    ? 'border-brand-600/60'
                    : 'border-neutral-200 opacity-70 dark:border-neutral-800'
                }`}
              >
                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                  {g.canvasLabel} · {g.userName || '—'} ·{' '}
                  {g.whats.map((w) => `${labels.what[w.what] ?? w.what}${w.n > 1 ? ` ×${w.n}` : ''}`).join(', ')}
                </span>
                {g.bodies.map((b, i) => (
                  <p key={i} className="mt-0.5 truncate">
                    {b}
                  </p>
                ))}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
