'use client';

/**
 * Entry page of a place-point review project (workflow 'geo', docs/design/geo-review.md). A copy of KouiHome's shape:
 * counts, per-volume cards with a 済 seal, a filter by the automatic result, "Continue", and (owner) import and export.
 * The counts come from GET /projects/{id}/geo-progress (about 755 rows are counted per view; no tally table).
 */

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { Link, useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';
import { GEO_STATUSES, geoChanged } from '@/domain/geo';
import type { GeoItem, GeoProgress } from '@/storage/types';
import './geo.css';

type Filter = 'all' | (typeof GEO_STATUSES)[number];

export function GeoHome({
  projectId,
  title,
  description,
  isOwner,
  canEdit,
}: {
  projectId: string;
  title: string;
  description: string;
  isOwner: boolean;
  canEdit: boolean;
}) {
  const t = useTranslations('Studio.geo');
  const router = useRouter();
  const [p, setP] = useState<GeoProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // The open volume: its items are listed under the volume cards (?grp= keeps it across the item screen and back).
  const params = useSearchParams();
  const [grp, setGrp] = useState<string | null>(params.get('grp') || null);
  const [loaded, setLoaded] = useState<{ grp: string; items: GeoItem[] } | null>(null);
  const rows = loaded && loaded.grp === grp ? loaded.items : null;

  useEffect(() => {
    if (!canEdit || !grp) return;
    let live = true;
    api
      .get<{ items: GeoItem[] }>(`/projects/${projectId}/geo-items?grp=${encodeURIComponent(grp)}`)
      .then((r) => live && setLoaded({ grp, items: r.items }))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [projectId, canEdit, grp]);

  const pickVolume = (g: string) => {
    const next = grp === g ? null : g;
    setGrp(next);
    setEmpty(false);
    const u = new URL(window.location.href);
    if (next) u.searchParams.set('grp', next);
    else u.searchParams.delete('grp');
    window.history.replaceState(window.history.state, '', u);
  };

  /** Query for geo-next and the item screen: the filter, and the open volume when `inVolume`. */
  const query = (inVolume: boolean) => {
    const qs = new URLSearchParams();
    if (filter !== 'all') qs.set('status', filter);
    if (inVolume && grp) qs.set('grp', grp);
    return qs.size ? `?${qs}` : '';
  };

  const load = () =>
    api
      .get<GeoProgress>(`/projects/${projectId}/geo-progress`)
      .then(setP)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    if (canEdit) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, canEdit]);

  const start = async (inVolume = false) => {
    setBusy(true);
    setEmpty(false);
    try {
      const q = query(inVolume);
      const r = await api.post<{ itemId: string | null }>(`/projects/${projectId}/geo-next${q}`);
      if (r.itemId) router.push(`/geo-items/${r.itemId}${q}`);
      else setEmpty(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    setImportMsg(t('home.importing'));
    try {
      const res = await fetch(`/api/v1/projects/${projectId}/geo-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-ndjson' },
        body: await file.text(),
        credentials: 'same-origin',
      });
      const data = (await res.json()) as { error?: string; inserted?: number; updated?: number; keptFixed?: number };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setImportMsg(t('home.imported', { inserted: data.inserted ?? 0, updated: data.updated ?? 0, keptFixed: data.keptFixed ?? 0 }));
      await load();
    } catch (e) {
      setImportMsg(t('home.importFailed', { msg: e instanceof Error ? e.message : String(e) }));
    }
  };

  const pct = p && p.total ? (100 * p.checked) / p.total : 0;

  return (
    <main className="geo geo-home">
      <section className="geo-hero">
        <h1>{title}</h1>
        {description && <p className="geo-desc">{description}</p>}
        {!canEdit && <p className="geo-note">{t('home.readOnly')}</p>}
        {canEdit && (
          <>
            <div className="geo-filter" role="group" aria-label={t('home.filter')}>
              <span>{t('home.filter')}:</span>
              {(['all', ...GEO_STATUSES] as Filter[]).map((f) => (
                <button key={f} type="button" className={`geo-chip ${filter === f ? 'is-on' : ''}`} onClick={() => setFilter(f)}>
                  {f === 'all' ? t('home.all') : t(`autoStatus.${f}` as 'autoStatus.decided')}
                </button>
              ))}
            </div>
            <div className="geo-actions">
              <button type="button" className="geo-go" disabled={busy || !p?.total} onClick={() => start(false)}>
                {busy ? t('home.picking') : t('home.continue')}
              </button>
              <a className="geo-sub" href={`/api/v1/projects/${projectId}/geo-export`}>
                {t('home.export')}
              </a>
              <Link className="geo-sub" href={`/projects/${projectId}?view=all`}>
                {t('home.ordinary')}
              </Link>
            </div>
            {empty && <p className="geo-note">{t('home.none')}</p>}
          </>
        )}
        {error && <p className="geo-error" role="alert">{error}</p>}
      </section>

      {canEdit && p && p.total === 0 && <p className="geo-note">{t('home.empty')}</p>}

      {canEdit && p && p.total > 0 && (
        <>
          <section className="geo-card">
            <h2>{t('home.overall')}</h2>
            <div className="geo-bar geo-bar-wide" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${pct}%` }} />
            </div>
            <dl className="geo-nums">
              <Num label={t('home.checked')} value={p.checked} sub={`/ ${p.total.toLocaleString()}`} />
              <Num label={t('home.asIs')} value={p.asIs} tone="ok" />
              <Num label={t('home.changed')} value={p.changed} tone="shu" />
              <Num label={t('home.noPoint')} value={p.noPoint} />
              <Num label={t('home.today')} value={p.today} />
            </dl>
          </section>

          <section className="geo-card">
            <h2>{t('home.you')}</h2>
            <dl className="geo-nums">
              <Num label={t('home.youToday')} value={p.mine.today} />
              <Num label={t('home.youWeek')} value={p.mine.week} />
              <Num label={t('home.youTotal')} value={p.mine.total} />
            </dl>
          </section>

          <section className="geo-card">
            <h2>{t('home.volumes')}</h2>
            <ul className="geo-board">
              {p.groups.map((g) => {
                const fin = g.total > 0 && g.checked >= g.total;
                return (
                  <li key={g.grp} className={`${fin ? 'is-done' : g.checked > 0 ? 'is-going' : ''} ${grp === g.grp ? 'is-open' : ''}`}>
                    <button type="button" className="geo-vol" aria-expanded={grp === g.grp} onClick={() => pickVolume(g.grp)}>
                      <span className="geo-chap">{t('home.volume', { grp: g.grp })}</span>
                      <span className="geo-bar">
                        <i className="ok" style={{ width: `${(100 * g.asIs) / g.total}%` }} />
                        <i className="shu" style={{ width: `${(100 * (g.changed + g.noPoint)) / g.total}%` }} />
                      </span>
                      <span className="geo-chap-n">
                        {g.checked}/{g.total} · {grp === g.grp ? t('home.hideList') : t('home.showList')}
                      </span>
                    </button>
                    {fin && <span className="geo-seal is-asIs">{t('home.volumeSeal')}</span>}
                  </li>
                );
              })}
            </ul>
          </section>

          {grp && (
            <section className="geo-card" aria-live="polite">
              <div className="geo-list-head">
                <h2>{t('home.listTitle', { grp })}</h2>
                <button type="button" className="geo-go" disabled={busy} onClick={() => start(true)}>
                  {busy ? t('home.picking') : t('home.continueVolume')}
                </button>
              </div>
              {!rows && <p className="geo-note">{t('home.loading')}</p>}
              {rows && (
                <GeoList
                  rows={rows.filter((r) => filter === 'all' || r.autoStatus === filter)}
                  href={(id) => `/geo-items/${id}${query(true)}`}
                  t={t}
                />
              )}
            </section>
          )}
        </>
      )}

      {isOwner && (
        <section className="geo-card">
          <h2>{t('home.owner')}</h2>
          <label className="geo-file">
            {t('home.import')}:{' '}
            <input
              type="file"
              accept=".jsonl,.ndjson,.json,application/x-ndjson,text/plain"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importFile(f);
              }}
            />
          </label>
          {importMsg && <p className="geo-note">{importMsg}</p>}
        </section>
      )}
    </main>
  );
}

/** One volume's items: number, name, the automatic result, and whether it has been checked (and how). */
function GeoList({ rows, href, t }: { rows: GeoItem[]; href: (id: string) => string; t: ReturnType<typeof useTranslations> }) {
  if (rows.length === 0) return <p className="geo-note">{t('home.listEmpty')}</p>;
  return (
    <table className="geo-list">
      <thead>
        <tr>
          <th>#</th>
          <th>{t('home.colName')}</th>
          <th>{t('home.colAuto')}</th>
          <th>{t('home.colState')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const kind = r.provenance !== 'fixed' ? null : r.lat === null ? 'noPoint' : geoChanged(r) ? 'changed' : 'asIs';
          return (
            <tr key={r.id} className={kind ? 'is-checked' : ''}>
              <td className="geo-list-n">{i + 1}</td>
              <td>
                <Link href={href(r.id)}>{r.name}</Link>
              </td>
              <td>{r.autoStatus ? t(`autoStatus.${r.autoStatus}` as 'autoStatus.decided') : '—'}</td>
              <td className={kind ? `is-${kind}` : 'is-open'}>{kind ? t(`home.${kind}`) : t('home.unchecked')}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Num({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: 'ok' | 'shu' }) {
  return (
    <div className={`geo-num-box ${tone ? `is-${tone}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        <b>{value.toLocaleString()}</b>
        {sub && <small>{sub}</small>}
      </dd>
    </div>
  );
}
