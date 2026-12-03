'use client';

import { useEffect, useState } from 'react';

import { buildAnnotationPage, buildTei, type ExportAnno, type ExportCanvasInfo } from '@/domain/annoExport';
import { api, ApiError } from '@/lib/client';

export interface AnnoExportLabels {
  title: string;
  intro: string;
  what: string;
  notes: string;
  chars: string;
  scope: string;
  scopeProject: string;
  format: string;
  formatAnnotations: string;
  formatManifest: string;
  formatTei: string;
  manifestNeedsSource: string;
  start: string;
  running: string;
  done: string;
  empty: string;
  failed: string;
}

interface Item {
  canvasUri: string;
  sourceId: string;
  canvas: ExportCanvasInfo;
  annos: ExportAnno[];
}
interface Page {
  items: Item[];
  sources: Record<string, { title: string; manifestUri: string | null; sortOrder: number }>;
  nextAfter: string | null;
}
type Format = 'annotations' | 'manifest' | 'tei';

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * IIIF / TEI export of notes and chars. A single source is built on the server (GET /sources/{id}/export, which also
 * makes the manifest). The whole project is read page by page and built here with the same pure functions
 * (domain/annoExport.ts), like the other export on this page.
 */
export function AnnoExportPanel({ projectId, labels }: { projectId: string; labels: AnnoExportLabels }) {
  const [sources, setSources] = useState<{ id: string; title: string }[]>([]);
  const [scope, setScope] = useState('project');
  const [format, setFormat] = useState<Format>('annotations');
  const [notes, setNotes] = useState(true);
  const [chars, setChars] = useState(true);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(0);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ sources: { id: string; title: string }[] }>(`/projects/${projectId}/sources`)
      .then((r) => setSources(r.sources))
      .catch(() => setSources([]));
  }, [projectId]);

  const include = [notes && 'notes', chars && 'chars'].filter(Boolean).join(',');
  const manifestBlocked = format === 'manifest' && scope === 'project';

  const run = async () => {
    setBusy(true);
    setMessage(null);
    setSeen(0);
    try {
      if (scope !== 'project') {
        // One source: the server builds it. A plain download keeps the browser's own progress and cookies.
        const res = await fetch(`/api/v1/sources/${scope}/export?format=${format}&include=${include}`);
        if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`, {});
        const ext = format === 'tei' ? 'xml' : 'json';
        save(await res.blob(), `${scope}-${format}.${ext}`);
        setMessage(labels.done.replace('{n}', '-'));
        return;
      }
      const items: Item[] = [];
      let srcs: Page['sources'] = {};
      let after: string | null = null;
      do {
        const r: Page = await api.get(
          `/projects/${projectId}/export/anno?limit=50&include=${include}${after ? `&after=${encodeURIComponent(after)}` : ''}`,
        );
        items.push(...r.items);
        srcs = { ...srcs, ...r.sources };
        after = r.nextAfter;
        setSeen(items.length);
      } while (after);
      if (items.length === 0) {
        setMessage(labels.empty);
        return;
      }
      // Source order, then the order of images within the source
      items.sort(
        (a, b) =>
          (srcs[a.sourceId]?.sortOrder ?? 0) - (srcs[b.sourceId]?.sortOrder ?? 0) ||
          a.sourceId.localeCompare(b.sourceId) ||
          (a.canvas.sortOrder ?? 0) - (b.canvas.sortOrder ?? 0),
      );
      if (format === 'tei') {
        const xml = buildTei(
          items.map((i) => ({ canvas: i.canvas, canvasUri: i.canvasUri, annos: i.annos })),
          { title: projectId },
        );
        save(new Blob([xml], { type: 'application/xml' }), `${projectId}.tei.xml`);
      } else {
        const pages = items.map((i) =>
          buildAnnotationPage(i.canvas, i.annos, { canvasUri: i.canvasUri, manifestUri: srcs[i.sourceId]?.manifestUri ?? null }),
        );
        save(new Blob([JSON.stringify(pages, null, 2)], { type: 'application/json' }), `${projectId}.annotations.json`);
      }
      setMessage(labels.done.replace('{n}', String(items.length)));
    } catch (e) {
      setMessage(`${labels.failed}${e instanceof ApiError ? `（${e.message}）` : ''}`);
    } finally {
      setBusy(false);
    }
  };

  const radio = (name: string, value: string, checked: boolean, onChange: () => void, label: string) => (
    <label key={value} className="mt-2 flex items-start gap-2 text-sm text-neutral-900 dark:text-neutral-100">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-1" />
      <span>{label}</span>
    </label>
  );

  return (
    <section className="mt-10 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.title}</h2>
      <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">{labels.intro}</p>
      <fieldset disabled={busy} className="mt-4">
        <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{labels.what}</legend>
        <label className="mt-2 flex items-center gap-2 text-sm text-neutral-900 dark:text-neutral-100">
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
          {labels.notes}
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm text-neutral-900 dark:text-neutral-100">
          <input type="checkbox" checked={chars} onChange={(e) => setChars(e.target.checked)} />
          {labels.chars}
        </label>
      </fieldset>
      <fieldset disabled={busy} className="mt-4">
        <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{labels.scope}</legend>
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="mt-2 rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
        >
          <option value="project">{labels.scopeProject}</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </fieldset>
      <fieldset disabled={busy} className="mt-4">
        <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{labels.format}</legend>
        {radio('annoFormat', 'annotations', format === 'annotations', () => setFormat('annotations'), labels.formatAnnotations)}
        {radio('annoFormat', 'manifest', format === 'manifest', () => setFormat('manifest'), labels.formatManifest)}
        {radio('annoFormat', 'tei', format === 'tei', () => setFormat('tei'), labels.formatTei)}
      </fieldset>
      {manifestBlocked && <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{labels.manifestNeedsSource}</p>}
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy || !include || manifestBlocked}
        className="mt-4 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
      >
        {busy ? labels.running.replace('{n}', String(seen)) : labels.start}
      </button>
      {message && (
        <p className="mt-3 text-sm text-neutral-700 dark:text-neutral-300" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
