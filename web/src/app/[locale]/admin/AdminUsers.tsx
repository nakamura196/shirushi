'use client';

import { useMemo, useState } from 'react';

import { LocalDateTime } from '@/components/LocalDateTime';
import type { AdminUserRow, AdminUsersView } from '@/lib/views/admin-overview';
import { AdminStats, AdminTable, fmt, type AdminLabels, type Col } from './AdminTable';

const ROLES = ['owner', 'reviewer', 'editor', 'viewer'] as const;

export function AdminUsers({ view, labels }: { view: AdminUsersView; labels: AdminLabels }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = useMemo(
    () => view.users.filter((u) => !needle || [u.name, u.email].some((x) => x.toLowerCase().includes(needle))),
    [view.users, needle],
  );
  const when = (iso: string | null) => (iso ? <LocalDateTime iso={iso} /> : labels.none);

  const cols: Col<AdminUserRow>[] = [
    {
      id: 'name',
      sort: (u) => u.name || u.email,
      cell: (u) => (
        <div className="ka-main">
          <span className="ka-strong">{u.name || labels.unnamed}</span>
          <span className="ka-sub">{u.email}</span>
        </div>
      ),
    },
    { id: 'owned', sort: (u) => u.nOwned, numeric: true, cell: (u) => fmt(u.nOwned) },
    {
      id: 'memberships',
      sort: (u) => Object.values(u.memberships).reduce((a, b) => a + (b ?? 0), 0),
      cell: (u) => {
        const roles = ROLES.filter((r) => u.memberships[r]);
        if (!roles.length) return labels.none;
        return (
          <span className="ka-chips">
            {roles.map((r) => (
              <span key={r} className="ka-tag">
                {labels.roles[r] ?? r} {u.memberships[r]}
              </span>
            ))}
          </span>
        );
      },
    },
    { id: 'personalProject', sort: (u) => (u.hasPersonalProject ? 1 : 0), cell: (u) => (u.hasPersonalProject ? '✓' : '') },
    { id: 'lastSeen', sort: (u) => u.lastSeenAt, cell: (u) => when(u.lastSeenAt) },
    { id: 'lastActivityAt', sort: (u) => u.lastActivityAt, cell: (u) => when(u.lastActivityAt) },
    { id: 'recent', sort: (u) => u.recentActivity, numeric: true, cell: (u) => fmt(u.recentActivity) },
  ];

  const s = labels.stats;
  return (
    <>
      <AdminStats
        items={[
          { label: s.users, value: fmt(rows.length) },
          { label: s.activeUsers, value: fmt(rows.filter((u) => u.recentActivity > 0).length) },
          { label: s.owners, value: fmt(rows.filter((u) => u.nOwned > 0).length) },
          { label: s.withPersonal, value: fmt(rows.filter((u) => u.hasPersonalProject).length) },
        ]}
      />
      <div className="ka-toolbar">
        <input
          type="search"
          className="ka-search"
          placeholder={labels.filterUsers}
          aria-label={labels.filterUsers}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <AdminTable cols={cols} rows={rows} labels={labels} initial={{ col: 'lastSeen', dir: 'desc' }} />
    </>
  );
}
