'use client';

/**
 * 資料情報 (書誌メタデータ) の表示。修正作業の途中で原本の情報を確かめるための欄。
 *
 * 史料の欄とコマの欄を並べる。項目名は決め打ちしない (domain/metadata.ts) ので、
 * 受け取った順にそのまま並べるだけ。
 *
 * **開いた時にだけ取りに行く。** エディタを開くたびに読むと、見ない人の分まで
 * 問い合わせが増える。値は平文で出し、URL だけの値はリンクにする。
 * 翻刻文のような長い値は最初の数行だけ出して、残りは畳む。
 *
 * `editing` を渡すと、コマの欄が編集できる (components/MetadataEditor.tsx)。
 * プロジェクトが項目を定義していれば (migrations/0018)、その項目が入力欄として上に並ぶ。
 */

import { useEffect, useState } from 'react';

import { fieldName, missingRequired, type FieldDef } from '@/domain/fields';
import type { ResourceMetadata } from '@/domain/metadata';
import { MetadataEditor, type MetadataEditorLabels } from './MetadataEditor';
import { api } from '@/lib/client';

export interface MetadataLabels {
  title: string;
  source: string;
  canvas: string;
  links: string;
  empty: string;
  loading: string;
  more: string;
  less: string;
}

const LONG = 160;

function Value({ value, labels }: { value: string; labels: MetadataLabels }) {
  const [open, setOpen] = useState(false);
  if (/^https?:\/\/\S+$/.test(value)) {
    return (
      <a href={value} target="_blank" rel="noopener noreferrer" className="break-all text-brand-700 hover:underline dark:text-brand-400">
        {value}
      </a>
    );
  }
  const long = value.length > LONG;
  return (
    <>
      <span className="whitespace-pre-wrap break-words">{long && !open ? `${value.slice(0, LONG)}…` : value}</span>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="ml-1 text-xs text-brand-700 hover:underline dark:text-brand-400"
        >
          {open ? labels.less : labels.more}
        </button>
      )}
    </>
  );
}

function Section({ heading, data, labels }: { heading: string; data: ResourceMetadata; labels: MetadataLabels }) {
  if (!data.metadata.length && !data.links.length) return null;
  return (
    <section className="mt-3">
      <h4 className="text-xs font-semibold text-neutral-500">{heading}</h4>
      {data.links.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-sm">
          {data.links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline dark:text-brand-400">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      )}
      {data.metadata.length > 0 && (
        <dl className="mt-1 grid grid-cols-[minmax(4rem,auto)_1fr] gap-x-3 gap-y-1 text-sm">
          {data.metadata.map((e, i) => (
            <div key={`${e.label}-${i}`} className="contents">
              <dt className="text-neutral-500">{e.label}</dt>
              <dd>
                <Value value={e.value} labels={labels} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/**
 * 項目定義 (migrations/0018) と編集に要るもの。サーバ側 (canvases/[id]/page.tsx) で組んで渡す。
 * 渡さなければ今までどおり表示だけ。
 */
export interface MetadataPanelEditing {
  sourceDefs: FieldDef[];
  canvasDefs: FieldDef[];
  canEdit: boolean;
  lang: 'ja' | 'en';
  /** 同じ史料の前のコマ。「前の画像から写す」に使う */
  prevCanvasId: string | null;
  /** 必須なのに空のコマの項目名（表示名）。見出しに出し、欄を最初から開く */
  missing: string[];
  /** `{names}` を項目名に置き換える */
  missingLabel: string;
  labels: MetadataEditorLabels;
}

export function MetadataPanel({
  canvasId,
  sourceId,
  labels,
  defaultOpen = false,
  editing,
}: {
  canvasId: string;
  sourceId: string;
  labels: MetadataLabels;
  defaultOpen?: boolean;
  editing?: MetadataPanelEditing;
}) {
  const [open, setOpen] = useState(defaultOpen || (editing?.missing.length ?? 0) > 0);
  const [data, setData] = useState<{ source: ResourceMetadata; canvas: ResourceMetadata } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>(editing?.missing ?? []);

  useEffect(() => {
    if (!open || data) return;
    let cancelled = false;
    Promise.all([
      api.get<ResourceMetadata>(`/sources/${sourceId}/metadata`),
      api.get<ResourceMetadata>(`/canvases/${canvasId}/metadata`),
    ])
      .then(([source, canvas]) => {
        if (!cancelled) setData({ source, canvas });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [open, data, sourceId, canvasId]);

  const empty =
    data && !data.source.metadata.length && !data.source.links.length && !data.canvas.metadata.length && !data.canvas.links.length;
  const hasDefs = !!editing && (editing.sourceDefs.length > 0 || editing.canvasDefs.length > 0);

  const onCanvasSaved = (m: ResourceMetadata) => {
    if (!editing) return;
    setData((cur) => (cur ? { ...cur, canvas: m } : cur));
    setMissing(missingRequired(editing.canvasDefs, m.metadata).map((d) => fieldName(d, editing.lang)));
  };

  return (
    <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-sm font-semibold">
        {labels.title}
        {editing && missing.length > 0 && (
          <span className="ml-2 font-normal text-amber-700 dark:text-amber-300">
            {editing.missingLabel.replace('{names}', missing.join('・'))}
          </span>
        )}
      </summary>
      {error ? (
        <p className="mt-2 text-sm text-red-600">{error}</p>
      ) : !data ? (
        <p className="mt-2 text-sm text-neutral-500">{labels.loading}</p>
      ) : editing && (editing.canEdit || hasDefs) ? (
        <>
          {/* コマの欄だけ編集できる。史料の欄は史料の画面で直す（ここは確かめるための表示）。 */}
          <section className="mt-3">
            <h4 className="text-xs font-semibold text-neutral-500">{labels.canvas}</h4>
            <MetadataEditor
              endpoint={`/canvases/${canvasId}/metadata`}
              defs={editing.canvasDefs}
              canEdit={editing.canEdit}
              lang={editing.lang}
              labels={editing.labels}
              initial={data.canvas}
              prevEndpoint={editing.prevCanvasId ? `/canvases/${editing.prevCanvasId}/metadata` : null}
              onSaved={onCanvasSaved}
            />
          </section>
          <section className="mt-3">
            <h4 className="text-xs font-semibold text-neutral-500">{labels.source}</h4>
            <MetadataEditor
              endpoint={`/sources/${sourceId}/metadata`}
              defs={editing.sourceDefs}
              canEdit={false}
              lang={editing.lang}
              labels={editing.labels}
              initial={data.source}
            />
          </section>
        </>
      ) : empty ? (
        <p className="mt-2 text-sm text-neutral-500">{labels.empty}</p>
      ) : (
        <>
          <Section heading={labels.canvas} data={data.canvas} labels={labels} />
          <Section heading={labels.source} data={data.source} labels={labels} />
        </>
      )}
    </details>
  );
}
