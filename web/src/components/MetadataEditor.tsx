'use client';

/**
 * 資料情報 (書誌メタデータ) 1 件ぶんの表示と編集。史料の画面と、編集画面の右欄の両方で使う。
 *
 * 上に**プロジェクトが定義した項目** (migrations/0018, domain/fields.ts)、
 * 下に**定義に無いが値がある項目**（IIIF や CSV から入ったもの）を並べる。
 * 定義が無いプロジェクトでは下の並びだけになり、今までの表示と同じ中身になる。
 *
 * 保存は `PUT .../metadata` を `mode: "replace"` で 1 回。画面に見えている全部を送る。
 * 空にした欄は項目ごと消える。値が変わっていなければサーバは書き込まない。
 */

import { useEffect, useMemo, useState } from 'react';

import {
  composeEntries,
  fieldName,
  FLAG_ON,
  splitByFields,
  type FieldDef,
  type FieldValue,
} from '@/domain/fields';
import type { MetadataEntry, MetadataLink, ResourceMetadata } from '@/domain/metadata';
import { api } from '@/lib/client';

export interface MetadataEditorLabels {
  edit: string;
  save: string;
  cancel: string;
  saving: string;
  saved: string;
  others: string;
  addEntry: string;
  entryLabel: string;
  entryValue: string;
  remove: string;
  links: string;
  addLink: string;
  linkLabel: string;
  linkUrl: string;
  copyPrev: string;
  copyPrevNone: string;
  /** `{n}` に写した項目の数が入る */
  copyPrevDone: string;
  copyPrevNoEmpty: string;
  notEntered: string;
  defaultValue: string;
  yes: string;
  no: string;
  choose: string;
  empty: string;
  more: string;
  less: string;
  unsaved: string;
}

const LONG = 160;

function Value({ value, labels }: { value: string; labels: MetadataEditorLabels }) {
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

const inputCls =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900';

function FieldInput({
  item,
  onChange,
  labels,
  lang,
}: {
  item: FieldValue;
  onChange: (v: string) => void;
  labels: MetadataEditorLabels;
  lang: 'ja' | 'en';
}) {
  const { def, value } = item;
  const name = fieldName(def, lang);
  // 例は欄の下に出すので、ここには既定値だけ（同じ例が 2 度出ないように）。
  const placeholder = def.default ?? '';
  switch (def.type) {
    case 'longtext':
      return (
        <textarea aria-label={name} value={value} placeholder={placeholder} rows={3} onChange={(e) => onChange(e.target.value)} className={inputCls} />
      );
    case 'choice':
      return (
        <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          <option value="">{def.default ? `${labels.defaultValue}: ${def.default}` : labels.choose}</option>
          {/* 選択肢に無い値が既に入っていても、黙って消さずに出しておく */}
          {value && !def.options.includes(value) && <option value={value}>{value}</option>}
          {def.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    case 'flag':
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value === FLAG_ON} onChange={(e) => onChange(e.target.checked ? FLAG_ON : '')} />
          {labels.yes}
        </label>
      );
    default:
      return <input aria-label={name} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
  }
}

/** 表示のときの値。空なら既定値を薄く、それも無ければ「未入力」（必須のときだけ）。 */
function DefinedValue({ item, labels }: { item: FieldValue; labels: MetadataEditorLabels }) {
  const { def, value } = item;
  if (value) {
    if (def.type === 'flag') return <span>{value === FLAG_ON ? labels.yes : value}</span>;
    return <Value value={value} labels={labels} />;
  }
  if (def.default !== null) {
    const shown = def.type === 'flag' ? labels.yes : def.default;
    return <span className="text-neutral-400 dark:text-neutral-500">{shown}</span>;
  }
  if (def.required) return <span className="text-amber-700 dark:text-amber-300">{labels.notEntered}</span>;
  return <span className="text-neutral-400 dark:text-neutral-500">—</span>;
}

export function MetadataEditor({
  endpoint,
  defs,
  canEdit,
  lang,
  labels,
  initial,
  prevEndpoint,
  onSaved,
}: {
  /** 例: `/canvases/<id>/metadata` */
  endpoint: string;
  defs: readonly FieldDef[];
  canEdit: boolean;
  lang: 'ja' | 'en';
  labels: MetadataEditorLabels;
  /** 最初の値。**マウント時にだけ読む** — 別のコマ・史料に切り替えるときは呼ぶ側で `key` を変える。 */
  initial: ResourceMetadata;
  /** 「前の画像から写す」の取得先。無ければボタンを出さない。 */
  prevEndpoint?: string | null;
  onSaved?: (m: ResourceMetadata) => void;
}) {
  const [data, setData] = useState<ResourceMetadata>(initial);
  const [editing, setEditing] = useState(false);
  const [defined, setDefined] = useState<FieldValue[]>([]);
  const [others, setOthers] = useState<MetadataEntry[]>([]);
  const [links, setLinks] = useState<MetadataLink[]>([]);
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'noprev' | 'copied' | 'noempty'>('idle');
  const [copiedCount, setCopiedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const view = useMemo(() => splitByFields(defs, data.metadata), [defs, data]);

  const startEdit = () => {
    const s = splitByFields(defs, data.metadata);
    setDefined(s.defined.map((x) => ({ ...x })));
    setOthers(s.others.map((e) => ({ ...e })));
    setLinks(data.links.map((l) => ({ ...l })));
    setError(null);
    setState('idle');
    setEditing(true);
  };

  const dirty = useMemo(() => {
    if (!editing) return false;
    const next = { metadata: composeEntries(defined, others), links: links.filter((l) => l.url.trim()) };
    return JSON.stringify(next) !== JSON.stringify({ metadata: composeEntries(view.defined, view.others), links: data.links });
  }, [editing, defined, others, links, view, data.links]);

  // 保存しないまま画面を離れようとしたら確かめる（別の画像へ移る、タブを閉じる）。
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const save = async () => {
    setState('busy');
    setError(null);
    try {
      const body = {
        mode: 'replace',
        metadata: composeEntries(defined, others),
        links: links.filter((l) => l.url.trim()).map((l) => ({ label: l.label.trim(), url: l.url.trim() })),
      };
      const res = await api.put<ResourceMetadata>(endpoint, body);
      const next = { metadata: res.metadata, links: res.links };
      setData(next);
      onSaved?.(next);
      setEditing(false);
      setState('saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('idle');
    }
  };

  /**
   * 前の画像の値を、**定義した項目のうち空いている欄にだけ**写す。1 通が 2 コマにまたがる、
   * 差出・宛所が続く、といった場合のため。写した後で直してから保存する（写しただけでは保存しない）。
   *
   * 値のある欄は上書きしない。1 通 1 コマの史料（歴代亀鑑など）では、取り込み済みの和暦・西暦が
   * 前の文書の値に置き換わってしまうため（2026-10-03 の操作動画の収録で見つけた）。
   */
  const copyPrev = async () => {
    if (!prevEndpoint) return;
    setError(null);
    try {
      const prev = await api.get<ResourceMetadata>(prevEndpoint);
      const s = splitByFields(defs, prev.metadata);
      if (!s.defined.some((x) => x.value)) {
        setState('noprev');
        return;
      }
      const fill = (x: FieldValue, i: number) => !x.value && !!s.defined[i].value;
      const n = defined.filter(fill).length;
      if (n === 0) {
        setState('noempty');
        return;
      }
      setDefined((cur) => cur.map((x, i) => (fill(x, i) ? { ...x, value: s.defined[i].value } : x)));
      setCopiedCount(n);
      setState('copied');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const nothing = !defs.length && !data.metadata.length && !data.links.length;

  if (!editing) {
    return (
      <div>
        {nothing ? (
          <p className="text-sm text-neutral-500">{labels.empty}</p>
        ) : (
          <>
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
            {(view.defined.length > 0 || view.others.length > 0) && (
              <dl className="mt-1 grid grid-cols-[minmax(4rem,auto)_1fr] gap-x-3 gap-y-1 text-sm">
                {view.defined.map((x) => (
                  <div key={`d-${x.def.label}`} className="contents">
                    <dt className="text-neutral-700 dark:text-neutral-300">{fieldName(x.def, lang)}</dt>
                    <dd>
                      <DefinedValue item={x} labels={labels} />
                    </dd>
                  </div>
                ))}
                {view.defined.length > 0 && view.others.length > 0 && (
                  <div className="col-span-2 mt-1 border-t border-neutral-200 pt-1 text-xs text-neutral-500 dark:border-neutral-800">
                    {labels.others}
                  </div>
                )}
                {view.others.map((e, i) => (
                  <div key={`o-${e.label}-${i}`} className="contents">
                    <dt className="text-neutral-500">{e.label}</dt>
                    <dd>
                      <Value value={e.value} labels={labels} />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
        {canEdit && (
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={startEdit}
              className="rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {labels.edit}
            </button>
            {state === 'saved' && <span className="text-sm text-green-700 dark:text-green-400">{labels.saved}</span>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      {prevEndpoint !== undefined && defs.length > 0 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void copyPrev()}
            disabled={!prevEndpoint}
            className="rounded-md border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            {labels.copyPrev}
          </button>
          {state === 'noprev' && <span className="text-xs text-neutral-500">{labels.copyPrevNone}</span>}
          {state === 'noempty' && <span className="text-xs text-neutral-500">{labels.copyPrevNoEmpty}</span>}
          {state === 'copied' && (
            <span className="text-xs text-neutral-500">{labels.copyPrevDone.replace('{n}', String(copiedCount))}</span>
          )}
        </div>
      )}

      {defined.map((x, i) => (
        <div key={`d-${x.def.label}`}>
          <label className="mb-0.5 block text-neutral-700 dark:text-neutral-300">
            {fieldName(x.def, lang)}
            {x.def.required && <span className="ml-0.5 text-amber-700 dark:text-amber-300">*</span>}
          </label>
          <FieldInput
            item={x}
            lang={lang}
            labels={labels}
            onChange={(v) => setDefined((cur) => cur.map((y, j) => (j === i ? { ...y, value: v } : y)))}
          />
          {x.def.hint && x.def.type !== 'flag' && <p className="mt-0.5 text-xs text-neutral-500">{x.def.hint}</p>}
        </div>
      ))}

      <div>
        {defined.length > 0 && (
          <p className="mb-1 border-t border-neutral-200 pt-2 text-xs text-neutral-500 dark:border-neutral-800">{labels.others}</p>
        )}
        {others.map((e, i) => (
          <div key={i} className="mb-1 flex items-start gap-1">
            <input
              aria-label={labels.entryLabel}
              placeholder={labels.entryLabel}
              value={e.label}
              onChange={(ev) => setOthers((cur) => cur.map((y, j) => (j === i ? { ...y, label: ev.target.value } : y)))}
              className={`${inputCls} max-w-[9rem]`}
            />
            <textarea
              aria-label={labels.entryValue}
              placeholder={labels.entryValue}
              value={e.value}
              rows={e.value.length > 40 ? 3 : 1}
              onChange={(ev) => setOthers((cur) => cur.map((y, j) => (j === i ? { ...y, value: ev.target.value } : y)))}
              className={inputCls}
            />
            <button
              type="button"
              aria-label={labels.remove}
              title={labels.remove}
              onClick={() => setOthers((cur) => cur.filter((_, j) => j !== i))}
              className="px-1 text-neutral-500 hover:text-red-600"
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setOthers((cur) => [...cur, { label: '', value: '' }])}
          className="text-xs text-brand-700 hover:underline dark:text-brand-400"
        >
          + {labels.addEntry}
        </button>
      </div>

      <div>
        <p className="mb-1 text-xs text-neutral-500">{labels.links}</p>
        {links.map((l, i) => (
          <div key={i} className="mb-1 flex items-start gap-1">
            <input
              aria-label={labels.linkLabel}
              placeholder={labels.linkLabel}
              value={l.label}
              onChange={(ev) => setLinks((cur) => cur.map((y, j) => (j === i ? { ...y, label: ev.target.value } : y)))}
              className={`${inputCls} max-w-[9rem]`}
            />
            <input
              aria-label={labels.linkUrl}
              placeholder="https://"
              value={l.url}
              onChange={(ev) => setLinks((cur) => cur.map((y, j) => (j === i ? { ...y, url: ev.target.value } : y)))}
              className={inputCls}
            />
            <button
              type="button"
              aria-label={labels.remove}
              title={labels.remove}
              onClick={() => setLinks((cur) => cur.filter((_, j) => j !== i))}
              className="px-1 text-neutral-500 hover:text-red-600"
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setLinks((cur) => [...cur, { label: '', url: '' }])}
          className="text-xs text-brand-700 hover:underline dark:text-brand-400"
        >
          + {labels.addLink}
        </button>
      </div>

      {error && <p className="text-red-700 dark:text-red-400">{error}</p>}
      {dirty && <p className="text-xs text-amber-700 dark:text-amber-300">{labels.unsaved}</p>}
      <div className="flex items-center gap-2 whitespace-nowrap">
        <button
          type="button"
          onClick={() => void save()}
          disabled={state === 'busy'}
          className="rounded-md bg-brand-600 px-3 py-1 text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {state === 'busy' ? labels.saving : labels.save}
        </button>
        <button
          type="button"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
          className="rounded-md border border-neutral-300 px-3 py-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}
