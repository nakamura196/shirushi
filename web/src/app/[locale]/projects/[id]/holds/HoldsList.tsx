'use client';

import { useMemo, useState } from 'react';

import { Link } from '@/i18n/routing';
import { ago } from '@/lib/ago';
import type { HoldSummary } from '@/storage/types';

export type Filter = 'open' | 'resolved' | 'all';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'すべて' },
  { key: 'open', label: '未解決' },
  { key: 'resolved', label: '解決済み' },
];

/** "5 日前", with the date on hover. The server and the browser may disagree by a minute, hence suppressHydrationWarning. */
function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={iso.slice(0, 10)} suppressHydrationWarning>
      {ago(iso)}
    </time>
  );
}

/**
 * The holds grouped by source (帖), with a filter. One or two lines each; the replies are on each hold's page. Filtering happens here, not in the URL,
 * so the page has one address and every hold is already loaded. `initial` only picks the starting
 * filter (the project page links here with ?status=open).
 */
export function HoldsList({
  holds,
  projectId,
  initial = 'all',
}: {
  holds: HoldSummary[];
  projectId: string;
  initial?: Filter;
}) {
  const [filter, setFilter] = useState<Filter>(initial);

  const counts = useMemo(() => {
    const open = holds.filter((h) => !h.resolvedAt).length;
    return { all: holds.length, open, resolved: holds.length - open };
  }, [holds]);

  const groups = useMemo(() => {
    const shown = holds.filter((h) =>
      filter === 'all' ? true : filter === 'open' ? !h.resolvedAt : !!h.resolvedAt,
    );
    // The server already orders by source, page and row; keep that order and cut it into sources.
    const out: { key: string; title: string; holds: HoldSummary[] }[] = [];
    for (const h of shown) {
      const key = h.sourceId ?? '';
      const last = out[out.length - 1];
      if (last && last.key === key) last.holds.push(h);
      else out.push({ key, title: h.sourceTitle || '（資料なし）', holds: [h] });
    }
    return out;
  }, [holds, filter]);

  if (holds.length === 0) {
    return (
      <section className="kh-card">
        <p className="kh-note">まだ保留はありません。</p>
      </section>
    );
  }

  return (
    <>
      <div className="kp-filter" role="group" aria-label="表示する保留">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className="kp-filter-btn"
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label}（{counts[f.key]}）
          </button>
        ))}
      </div>

      {groups.length === 0 && (
        <section className="kh-card">
          <p className="kh-note">該当する保留はありません。</p>
        </section>
      )}

      {groups.map((g) => (
        <section key={g.key} className="kh-card">
          <h2>
            {g.title}（{g.holds.length}）
          </h2>
          <ul className="kp-list">
            {g.holds.map((h) => (
              <HoldItem key={h.id} hold={h} projectId={projectId} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** One line on where it is, how it stands, who asked and when; one line of the question. The whole item opens the hold's page. */
function HoldItem({ hold: h, projectId }: { hold: HoldSummary; projectId: string }) {
  const firstLine = h.body.split('\n').find((l) => l.trim() !== '') ?? '';
  return (
    <li className={`kp-item${h.resolvedAt ? ' is-resolved' : ''}`}>
      <Link className="kp-link" href={`/projects/${projectId}/holds/${h.id}`}>
        <span className="kp-head">
          <span className="kp-where">
            {h.canvasLabel}
            {h.rowNumber !== null && <> {h.rowNumber} 行目</>}
          </span>
          <span className={`kp-state${h.resolvedAt ? ' is-resolved' : ''}`}>
            {h.resolvedAt ? '解決済み' : '未解決'}
          </span>
          <span className="kp-meta">
            {h.userName || '名前なし'} さん・
            <When iso={h.createdAt} />
            {h.replyCount > 0 && `・返信 ${h.replyCount} 件`}
          </span>
        </span>
        <span className="kp-q">{firstLine}</span>
      </Link>
    </li>
  );
}
