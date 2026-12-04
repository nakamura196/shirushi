'use client';

import { useMemo, useState } from 'react';

import { Link } from '@/i18n/routing';
import type { HoldThread } from '@/storage/types';

export type Filter = 'open' | 'resolved' | 'all';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'すべて' },
  { key: 'open', label: '未解決' },
  { key: 'resolved', label: '解決済み' },
];

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const who = (name: string) => `${name || '名前なし'} さん`;

/**
 * The holds grouped by source (帖), with a filter. Filtering happens here, not in the URL,
 * so the page has one address and every hold is already loaded. `initial` only picks the starting
 * filter (the project page links here with ?status=open).
 */
export function HoldsList({ holds, initial = 'all' }: { holds: HoldThread[]; initial?: Filter }) {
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
    const out: { key: string; title: string; holds: HoldThread[] }[] = [];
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
              <HoldItem key={h.id} hold={h} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function HoldItem({ hold: h }: { hold: HoldThread }) {
  const deleted = h.rowText === null;
  const href = `/canvases/${h.canvasId}${!deleted && h.targetId ? `?char=${h.targetId}` : ''}`;
  return (
    <li className={`kp-item${h.resolvedAt ? ' is-resolved' : ''}`}>
      <div className="kp-head">
        <span className="kp-where">
          {h.canvasLabel}
          {h.rowNumber !== null && <> {h.rowNumber} 行目</>}
        </span>
        <span className={`kp-state${h.resolvedAt ? ' is-resolved' : ''}`}>
          {h.resolvedAt ? `解決済み ${day(h.resolvedAt)}` : '未解決'}
        </span>
        <Link className="kp-open" href={href}>
          {deleted ? 'この頁を開く →' : 'この行を開く →'}
        </Link>
      </div>

      {deleted ? (
        <p className="kp-row kp-row-gone">この行は消されました</p>
      ) : (
        <p className="kp-row">{h.rowText || '（空の行）'}</p>
      )}

      <div className="kp-msg">
        <p className="kp-body">{h.body}</p>
        <p className="kp-meta">
          {who(h.userName)}・{day(h.createdAt)}
        </p>
      </div>

      {h.replies.length > 0 && (
        <ul className="kp-replies">
          {h.replies.map((r) => (
            <li key={r.id} className="kp-msg">
              <p className="kp-body">{r.body}</p>
              <p className="kp-meta">
                {who(r.userName)}・{day(r.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}

      {h.resolution && <p className="kp-resolution">決め方: {h.resolution}</p>}
    </li>
  );
}
