'use client';

import { useMemo, useState } from 'react';

import { LocalDateTime } from '@/components/LocalDateTime';
import { Link } from '@/i18n/routing';
import type { AdminProjectRow, AdminProjectsView } from '@/lib/views/admin-overview';
import { AdminStats, AdminTable, fmt, formatBytes, type AdminLabels, type Col } from './AdminTable';

const STATUSES = ['approved', 'needs_review', 'in_progress', 'untouched'] as const;

/** One bar per project: approved, needs review, in progress, untouched (left to right). */
function Progress({ p, labels }: { p: AdminProjectRow; labels: AdminLabels }) {
  const total = p.nCanvases || 1;
  const title = STATUSES.map((s) => `${labels.cols[s]} ${fmt(p.status[s])}`).join(' · ');
  return (
    <div className="ka-progress" title={title}>
      <div className="ka-bar" aria-hidden>
        {STATUSES.map((s) =>
          p.status[s] ? <span key={s} className={`ka-bar-${s}`} style={{ width: `${(p.status[s] / total) * 100}%` }} /> : null,
        )}
      </div>
      <span className="ka-sub">
        {labels.cols.approved} {fmt(p.status.approved)} / {fmt(p.nCanvases)}
      </span>
    </div>
  );
}

export function AdminProjects({ view, labels }: { view: AdminProjectsView; labels: AdminLabels }) {
  const [q, setQ] = useState('');
  const [showPersonal, setShowPersonal] = useState(false);
  const needle = q.trim().toLowerCase();

  const rows = useMemo(
    () =>
      view.projects.filter(
        (p) =>
          (showPersonal || !p.personal) &&
          (!needle || [p.title, p.ownerName, p.ownerEmail].some((x) => x.toLowerCase().includes(needle))),
      ),
    [view.projects, showPersonal, needle],
  );

  const sum = (f: (p: AdminProjectRow) => number) => rows.reduce((a, p) => a + f(p), 0);
  const nCanvases = sum((p) => p.nCanvases);
  const nApproved = sum((p) => p.status.approved);
  const nAnn = sum((p) => p.nChars + p.nKaos + p.nMarks + p.nNotes);

  const cols: Col<AdminProjectRow>[] = [
    {
      id: 'title',
      sort: (p) => p.title,
      cell: (p) => (
        <div className="ka-main">
          <Link href={`/projects/${p.id}`} className="ka-link">
            {p.title || labels.unnamed}
          </Link>
          <span className="ka-sub">
            {p.ownerName || p.ownerEmail || labels.none}
            <span className={`ka-tag${p.visibility === 'public' ? ' ka-tag-public' : ''}`}>
              {p.visibility === 'public' ? labels.public : labels.private}
            </span>
            {p.personal && <span className="ka-tag">{labels.personal}</span>}
          </span>
        </div>
      ),
    },
    {
      id: 'progress',
      sort: (p) => (p.nCanvases ? p.status.approved / p.nCanvases : 0),
      cell: (p) => <Progress p={p} labels={labels} />,
    },
    { id: 'canvases', sort: (p) => p.nCanvases, numeric: true, cell: (p) => fmt(p.nCanvases) },
    { id: 'chars', sort: (p) => p.nChars, numeric: true, cell: (p) => fmt(p.nChars) },
    { id: 'kaos', sort: (p) => p.nKaos, numeric: true, cell: (p) => fmt(p.nKaos) },
    { id: 'marks', sort: (p) => p.nMarks, numeric: true, cell: (p) => fmt(p.nMarks) },
    { id: 'notes', sort: (p) => p.nNotes, numeric: true, cell: (p) => fmt(p.nNotes) },
    {
      id: 'lastActivity',
      sort: (p) => p.lastActivity?.at ?? null,
      cell: (p) =>
        p.lastActivity ? (
          <div className="ka-main">
            <LocalDateTime iso={p.lastActivity.at} />
            {p.lastActivity.userName && <span className="ka-sub">{p.lastActivity.userName}</span>}
          </div>
        ) : (
          labels.none
        ),
    },
    { id: 'size', sort: (p) => p.estimatedBytes, numeric: true, cell: (p) => `≈ ${formatBytes(p.estimatedBytes)}` },
  ];

  const s = labels.stats;
  return (
    <>
      <AdminStats
        items={[
          { label: s.projects, value: fmt(rows.length) },
          {
            label: s.canvases,
            value: fmt(nCanvases),
            sub: s.approvedShare.replace('{pct}', nCanvases ? String(Math.round((nApproved / nCanvases) * 100)) : '0'),
          },
          { label: s.annotations, value: fmt(nAnn), sub: s.annotationsSub },
          {
            label: s.database,
            value: view.totalBytes === null ? '—' : formatBytes(view.totalBytes),
            sub: `${s.estimatedSum} ≈ ${formatBytes(view.estimatedBytes)}`,
          },
        ]}
      />
      <div className="ka-toolbar">
        <input
          type="search"
          className="ka-search"
          placeholder={labels.filter}
          aria-label={labels.filter}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="ka-check">
          <input type="checkbox" checked={showPersonal} onChange={(e) => setShowPersonal(e.target.checked)} />
          {labels.showPersonal}
        </label>
        <ul className="ka-legend" aria-label={labels.cols.progress}>
          {STATUSES.map((st) => (
            <li key={st}>
              <span className={`ka-swatch ka-bar-${st}`} />
              {labels.cols[st]}
            </li>
          ))}
        </ul>
      </div>
      <AdminTable cols={cols} rows={rows} labels={labels} initial={{ col: 'lastActivity', dir: 'desc' }} />
      <p className="ka-foot">
        {labels.estimateNote} {labels.imagesNote}
      </p>
    </>
  );
}
