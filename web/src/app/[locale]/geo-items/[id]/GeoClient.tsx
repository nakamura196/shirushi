'use client';

/**
 * The item screen of the place-point review (projects.workflow = 'geo', docs/design/geo-review.md).
 * One place name per screen: text and candidates on the left, the map (GeoMap, loaded lazily) on the right.
 *
 *   accept (Space / 1-6) | place (P, click) | keep C (K) | none (N) | undo (U) | former site (F)
 *
 * Nothing is remembered in the browser: the state is on the item row. Saves go one after another (a queue);
 * each carries the revision the screen saw, and a 409 shows the current value and who changed it.
 * The work-in-progress claim is taken on open, refreshed every 5 minutes while active, and released on leave.
 * Nothing from Wikidata is shown here (the review must stay independent of the paper's check).
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { Link, useRouter } from '@/i18n/routing';
import { api, ApiError } from '@/lib/client';
import { geoChanged } from '@/domain/geo';
import {
  formatKm,
  haversineKm,
  initialSelection,
  keyCommand,
  spaceAction,
  type LatLon,
} from '@/domain/geo-ui';
import type { GeoClaim, GeoItem } from '@/storage/types';
import '../../projects/[id]/geo/geo.css';

const GeoMap = lazy(() => import('./GeoMap'));

const CLAIM_EVERY_MS = 5 * 60_000;

type Claim = { mine: boolean; holder: GeoClaim };

export function GeoClient({ itemId }: { itemId: string }) {
  const t = useTranslations('Studio.geo');
  const router = useRouter();
  const params = useSearchParams();
  const status = params.get('status') || 'all';
  // A volume chosen on the entry page: prev/next and "next free item" stay inside it.
  const grp = params.get('grp') || null;
  const qs = new URLSearchParams();
  if (status !== 'all') qs.set('status', status);
  if (grp) qs.set('grp', grp);
  const q = qs.size ? `?${qs}` : '';
  const home = (projectId: string) => `/projects/${projectId}${grp ? `?grp=${encodeURIComponent(grp)}` : ''}`;

  const [item, setItem] = useState<GeoItem | null>(null);
  const [all, setAll] = useState<GeoItem[]>([]);
  const [claim, setClaim] = useState<Claim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Where the map should move after a candidate is chosen (null on load: the map fits all points instead).
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null);
  const [placing, setPlacing] = useState(false);
  const [pending, setPending] = useState<LatLon | null>(null);
  const [note, setNote] = useState('');
  // false while rendering on the server: the lazy map (MapLibre needs the browser) is only created on the client
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const itemRef = useRef<GeoItem | null>(null);
  useEffect(() => {
    itemRef.current = item;
  });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lastAct = useRef(0);
  const choose = useCallback((n: number) => {
    setSelected(n);
    setPending(null);
    const cd = itemRef.current?.candidates.find((x) => x.n === n);
    if (cd) setFocus((f) => ({ lat: cd.lat, lon: cd.lon, key: (f?.key ?? 0) + 1 }));
  }, []);

  // Load the item (with who holds it) and the whole list (prev / next, position, volume progress).
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const r = await api.get<{ item: GeoItem; claim: GeoClaim | null }>(`/geo-items/${itemId}`);
        if (dead) return;
        setItem(r.item);
        setNote(r.item.note ?? '');
        setSelected(initialSelection(r.item));
        const l = await api.get<{ items: GeoItem[] }>(`/projects/${r.item.projectId}/geo-items`);
        if (!dead) setAll(l.items);
      } catch (e) {
        if (!dead) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      dead = true;
    };
  }, [itemId]);

  // The claim: take on open, refresh every 5 minutes while active, release on leave.
  const projectId = item?.projectId;
  useEffect(() => {
    if (!projectId) return;
    const take = () =>
      api
        .post<Claim>(`/geo-items/${itemId}/claim`)
        .then(setClaim)
        .catch(() => {}); // a failed claim does not stop the work: saving checks the revision
    lastAct.current = Date.now();
    void take();
    const mark = () => {
      lastAct.current = Date.now();
    };
    window.addEventListener('keydown', mark);
    window.addEventListener('pointerdown', mark);
    const timer = setInterval(() => {
      if (Date.now() - lastAct.current < CLAIM_EVERY_MS) void take();
    }, CLAIM_EVERY_MS);
    const release = () => {
      void fetch(`/api/v1/geo-items/${itemId}/claim`, { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
    };
    window.addEventListener('pagehide', release);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', mark);
      window.removeEventListener('pointerdown', mark);
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [itemId, projectId]);

  const locked = claim !== null && !claim.mine;

  const filtered = useMemo(
    () => all.filter((x) => (status === 'all' || x.autoStatus === status) && (!grp || x.grp === grp)),
    [all, status, grp],
  );
  const idx = filtered.findIndex((x) => x.id === itemId);
  const prevId = idx > 0 ? filtered[idx - 1].id : null;
  const nextId = idx >= 0 && idx < filtered.length - 1 ? filtered[idx + 1].id : null;
  const groupRows = useMemo(() => all.filter((x) => item && x.grp === item.grp), [all, item]);
  const groupDone = groupRows.filter((x) => (x.id === itemId && item ? item.provenance : x.provenance) === 'fixed').length;

  const go = useCallback((id: string) => router.push(`/geo-items/${id}${q}`), [router, q]);

  /** One save, after the ones before it. A 409 shows the current value and who changed it. */
  const save = useCallback(
    (body: Record<string, unknown>): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        const cur = itemRef.current;
        if (!cur) return false;
        setSaving(true);
        setMsg(null);
        try {
          const r = await api.patch<{ item: GeoItem }>(`/geo-items/${cur.id}`, { ...body, expect: { revision: cur.revision } });
          setItem(r.item);
          itemRef.current = r.item;
          setAll((a) => a.map((x) => (x.id === r.item.id ? r.item : x)));
          return true;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) {
            const current = e.data.current as GeoItem;
            const who = (e.data.updatedByName as string | null) || t('conflictUnknown');
            setItem(current);
            itemRef.current = current;
            setNote(current.note ?? '');
            setPending(null);
            setMsg(t('conflict', { name: who }));
          } else {
            setMsg(t('saveFailed', { msg: e instanceof Error ? e.message : String(e) }));
          }
          return false;
        } finally {
          setSaving(false);
        }
      };
      const p = queue.current.then(run, run);
      queue.current = p;
      return p;
    },
    [t],
  );

  /** After a decision: the next free unchecked item in the current filter (taken in the same call). */
  const advance = useCallback(async () => {
    const cur = itemRef.current;
    if (!cur) return;
    try {
      const r = await api.post<{ itemId: string | null }>(`/projects/${cur.projectId}/geo-next${q}`);
      if (r.itemId) go(r.itemId);
      else router.push(home(cur.projectId));
    } catch {
      router.push(home(cur.projectId));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, go, router, grp]);

  /** The note rides along with any action that follows; blur saves it alone. */
  const noteField = () => (item && note !== (item.note ?? '') ? { note } : {});

  const decide = useCallback(
    async (body: Record<string, unknown>) => {
      const ok = await save({ ...body, ...noteField() });
      if (ok) {
        setPending(null);
        setPlacing(false);
        await advance();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [save, advance, note, item],
  );

  const command = useCallback(
    (cmd: ReturnType<typeof keyCommand>) => {
      const cur = itemRef.current;
      if (!cmd || !cur || locked) return;
      switch (cmd.type) {
        case 'select':
          choose(cmd.n);
          break;
        case 'accept': {
          const a = spaceAction({ pending, selected, candidates: cur.candidates, hasC: cur.cLat !== null });
          if (a.type === 'accept') void decide({ action: 'accept', n: a.n });
          else if (a.type === 'manual') void decide({ action: 'manual', lat: a.lat, lon: a.lon });
          else if (a.type === 'keep_c') void decide({ action: 'keep_c' });
          else void decide({ action: 'none' });
          break;
        }
        case 'place':
          setPlacing((p) => !p);
          break;
        case 'keep_c':
          if (cur.cLat !== null) void decide({ action: 'keep_c' });
          break;
        case 'none':
          void decide({ action: 'none' });
          break;
        case 'undo':
          setPending(null);
          void save({ action: 'undo' });
          break;
        case 'former':
          void save({ action: 'meta', site: cur.site === 'former' ? null : 'former' });
          break;
        case 'prev':
          if (prevId) go(prevId);
          break;
        case 'next':
          if (nextId) go(nextId);
          break;
      }
    },
    [locked, pending, selected, decide, save, go, prevId, nextId, choose],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlacing(false);
        setPending(null);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable === true;
      const cmd = keyCommand({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, inField }, itemRef.current?.candidates.length ?? 0);
      if (!cmd) return;
      e.preventDefault();
      command(cmd);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [command]);

  if (error) return <main className="geo"><p className="geo-error" role="alert">{t('failed')}: {error}</p></main>;
  if (!item) return <main className="geo"><p className="geo-note">{t('loading')}</p></main>;

  const c: LatLon | null = item.cLat !== null && item.cLon !== null ? { lat: item.cLat, lon: item.cLon } : null;
  const saved: LatLon | null = item.lat !== null && item.lon !== null ? { lat: item.lat, lon: item.lon } : null;
  // Unchecked: the machine's point usually sits on a candidate pin, which the selected outline already marks; drawing a
  // star there would hide the pin's number. Show it only when it is off every candidate.
  const onPin = saved !== null && item.candidates.some((x) => Math.abs(x.lat - saved.lat) < 1e-6 && Math.abs(x.lon - saved.lon) < 1e-6);
  const star: LatLon | null = pending ?? (item.provenance === 'fixed' || !onPin ? saved : null);
  const act = spaceAction({ pending, selected, candidates: item.candidates, hasC: c !== null });
  const primary =
    act.type === 'accept' ? t('act.acceptN', { n: act.n }) : act.type === 'manual' ? t('act.manual') : act.type === 'keep_c' ? t('act.keepC') : t('act.none');
  const seal = item.provenance === 'fixed' ? (item.lat === null ? 'none' : geoChanged(item) ? 'changed' : 'asIs') : null;
  const pct = groupRows.length ? (100 * groupDone) / groupRows.length : 0;
  const dist = (n: number) => {
    const cand = item.candidates.find((x) => x.n === n)!;
    const km = cand.from_point_km ?? (c ? haversineKm(c, cand) : null);
    return km === null ? '' : t('fromC', { d: formatKm(km) });
  };

  return (
    <div className="geo geo-item">
      <header className="geo-top">
        <Link className="geo-back" href={home(item.projectId)}>
          ← {t('back')}
        </Link>
        <h1>
          <span className="geo-grp">{item.grp}</span>
          <span className="geo-pos">{idx >= 0 ? t('position', { i: idx + 1, n: filtered.length }) : ''}</span>
        </h1>
        <div className="geo-progress" aria-label={`${groupDone} / ${groupRows.length}`}>
          <span className="geo-bar">
            <i style={{ width: `${pct}%` }} />
          </span>
          <span className="geo-num">
            <b>{groupDone}</b> / {groupRows.length}
          </span>
        </div>
        <p className="geo-help">{t('help')}</p>
      </header>

      {locked && claim && (
        <div className="geo-claimed" role="alert">
          {t('claimedBy', { name: claim.holder.name || t('claimedUnknown') })}
        </div>
      )}
      {msg && <div className="geo-msg" role="alert">{msg}</div>}

      <div className="geo-main">
        <section className="geo-left">
          <div className="geo-name">
            <h2>{item.name}</h2>
            {seal && <span className={`geo-seal is-${seal}`} title={t('done')}>{t(`seal.${seal}`)}</span>}
          </div>
          <p className="geo-auto">
            {t('auto')}: <b>{item.autoStatus ? t(`autoStatus.${item.autoStatus}` as 'autoStatus.decided') : '—'}</b>
          </p>
          {item.detail && <p className="geo-detail">{item.detail}</p>}
          {item.terms.length > 0 && (
            <p className="geo-terms">
              <span>{t('terms')}: </span>
              {item.terms.join(' · ')}
            </p>
          )}

          <h3>{t('candidates')}</h3>
          {item.candidates.length === 0 ? (
            <p className="geo-note">{t('noCandidates')}</p>
          ) : (
            <ul className="geo-cands">
              {item.candidates.map((cd) => (
                <li
                  key={cd.n}
                  className={`${selected === cd.n ? 'is-selected' : ''} ${hover === cd.n ? 'is-hover' : ''}`}
                  onMouseEnter={() => setHover(cd.n)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => choose(cd.n)}
                >
                  <span className="geo-n">{cd.n}</span>
                  <span className="geo-cb">{cd.body}</span>
                  <span className="geo-cd">{cd.dict}</span>
                  <span className="geo-cdist">{dist(cd.n)}</span>
                  <span className="geo-csel">{selected === cd.n ? t('selected') : t('select')}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="geo-acts">
            <button type="button" className="geo-btn geo-primary" disabled={locked || saving} onClick={(e) => { e.currentTarget.blur(); command({ type: 'accept' }); }}>
              {primary} <kbd>Space</kbd>
            </button>
            <button type="button" className={`geo-btn ${placing ? 'is-on' : ''}`} disabled={locked} onClick={(e) => { e.currentTarget.blur(); command({ type: 'place' }); }}>
              {placing ? t('act.placing') : t('act.place')} <kbd>P</kbd>
            </button>
            {c && (
              <button type="button" className="geo-btn" disabled={locked || saving} onClick={(e) => { e.currentTarget.blur(); command({ type: 'keep_c' }); }}>
                {t('act.keepC')} <kbd>K</kbd>
              </button>
            )}
            <button type="button" className="geo-btn" disabled={locked || saving} onClick={(e) => { e.currentTarget.blur(); command({ type: 'none' }); }}>
              {t('act.none')} <kbd>N</kbd>
            </button>
            <button type="button" className="geo-btn" disabled={locked || saving || item.provenance !== 'fixed'} onClick={(e) => { e.currentTarget.blur(); command({ type: 'undo' }); }}>
              {t('act.undo')} <kbd>U</kbd>
            </button>
          </div>
          <label className="geo-former">
            <input type="checkbox" checked={item.site === 'former'} disabled={locked} onChange={() => command({ type: 'former' })} /> {t('act.former')} <kbd>F</kbd>
          </label>
          <label className="geo-notebox">
            <span>{t('note')}</span>
            <textarea
              value={note}
              rows={2}
              disabled={locked}
              placeholder={t('notePlaceholder')}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => {
                if (note !== (item.note ?? '')) void save({ action: 'meta', note });
              }}
            />
          </label>
          <nav className="geo-nav">
            {prevId ? <Link className="geo-btn" href={`/geo-items/${prevId}${q}`}>{t('prev')}</Link> : <span />}
            {saving && <span className="geo-note">{t('saving')}</span>}
            {nextId ? <Link className="geo-btn" href={`/geo-items/${nextId}${q}`}>{t('next')}</Link> : <span />}
          </nav>
        </section>

        <section className="geo-right">
          {mounted && (
            <Suspense fallback={<div className="geo-map-fail">{t('loading')}</div>}>
              <GeoMap
                c={c}
                candidates={item.candidates}
                star={star}
                selected={selected}
                hover={hover}
                placing={placing}
                editable={!locked}
                fitKey={item.id}
                focus={focus}
                onPlace={(p) => {
                  setPending(p);
                  setSelected(null);
                }}
                onHover={setHover}
                onSelect={choose}
                labels={{
                  std: t('map.std'),
                  pale: t('map.pale'),
                  photo: t('map.photo'),
                  fitAll: t('map.fitAll'),
                  loadFailed: t('map.loadFailed'),
                }}
              />
            </Suspense>
          )}
          <p className="geo-legend">
            <i className="geo-c" /> {t('cPoint')} <i className="geo-pin">1</i> {t('candidates')}
            {star && (
              <>
                {' '}<i className="geo-star">★</i> {pending ? t('pending') : seal ? t('chosen') : t('proposed')}
              </>
            )}
          </p>
        </section>
      </div>
    </div>
  );
}
