'use client';

import { useMemo, useState } from 'react';

/** Strings shared by both admin tables (resolved on the server side of the body). */
export interface AdminLabels {
  filter: string;
  filterUsers: string;
  showPersonal: string;
  personal: string;
  private: string;
  public: string;
  none: string;
  unnamed: string;
  empty: string;
  roles: Record<string, string>;
  cols: Record<string, string>;
  stats: Record<string, string>;
  estimateNote: string;
  imagesNote: string;
}

type Dir = 'asc' | 'desc';
type Cell = string | number | null;

/** Human-readable bytes (binary units). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

function compare(a: Cell, b: Cell): number {
  // Empty values sort last in either direction (handled by the caller).
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function sortRows<T>(rows: T[], key: ((r: T) => Cell) | undefined, dir: Dir): T[] {
  if (!key) return rows;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = key(x);
    const b = key(y);
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return sign * compare(a, b);
  });
}

export interface Col<T> {
  id: string;
  sort: (r: T) => Cell;
  cell: (r: T) => React.ReactNode;
  numeric?: boolean;
}

/** A sortable table in a panel. Click a header to sort; click again to reverse. */
export function AdminTable<T extends { id: string }>({
  cols,
  rows,
  labels,
  initial,
}: {
  cols: Col<T>[];
  rows: T[];
  labels: AdminLabels;
  initial: { col: string; dir: Dir };
}) {
  const [sort, setSort] = useState(initial);
  const col = cols.find((c) => c.id === sort.col);
  const sorted = useMemo(() => sortRows(rows, col?.sort, sort.dir), [rows, col, sort.dir]);
  const click = (id: string) =>
    setSort((s) => (s.col === id ? { col: id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col: id, dir: 'desc' }));
  if (rows.length === 0) return <p className="ka-empty">{labels.empty}</p>;
  return (
    <div className="ka-panel">
      <div className="ka-scroll">
        <table className="ka-table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th
                  key={c.id}
                  className={c.numeric ? 'ka-num' : undefined}
                  aria-sort={sort.col === c.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                >
                  <button type="button" className="ka-sort" onClick={() => click(c.id)}>
                    {labels.cols[c.id] ?? c.id}
                    {sort.col === c.id && (
                      <span className="ka-arrow" aria-hidden>
                        {sort.dir === 'asc' ? '↑' : '↓'}
                      </span>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id}>
                {cols.map((c) => (
                  <td key={c.id} className={c.numeric ? 'ka-num' : undefined}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A row of headline numbers above a table. */
export function AdminStats({ items }: { items: { label: string; value: string; sub?: string }[] }) {
  return (
    <dl className="ka-stats">
      {items.map((it) => (
        <div key={it.label} className="ka-stat">
          <dt>{it.label}</dt>
          <dd>{it.value}</dd>
          {it.sub && <dd className="ka-stat-sub">{it.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

export const fmt = (n: number) => n.toLocaleString();
