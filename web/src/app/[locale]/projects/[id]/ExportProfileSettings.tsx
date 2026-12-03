'use client';

/**
 * 書き出しの形式の設定（owner のみ）。どんな列の表を書き出すかを、プロジェクトごとに決める (migrations/0026)。
 * 設計は docs/FIELD_DEFINITIONS.md §7、規則は domain/exportProfile.ts。
 *
 * 形式は JSON で読み込み・書き出しもできる（他のプロジェクトで作った形式を持ち込むため）。
 * 読み込んだだけでは保存しない。画面で確かめてから「保存」を押す。
 */

import { useState } from 'react';

import {
  EXPORT_PROFILE_LIMITS,
  EXPORT_UNITS,
  ExportProfileError,
  parseExportProfiles,
  parseProfileJson,
  SKIP_RULES,
  toPlainProfile,
  type ExportColumn,
  type ExportProfile,
  type ExportSource,
  type SimpleSourceType,
  type SkipRule,
} from '@/domain/exportProfile';
import { useRouter } from '@/i18n/routing';
import { SOURCE_GROUPS, type ExportProfileLabels } from '@/lib/export-profile-labels';
import { api } from '@/lib/client';

const inputCls =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900';
const linkBtn = 'text-brand-700 hover:underline dark:text-brand-400';

const newSource = (type: string): ExportSource =>
  type === 'field' ? { type: 'field', name: '' } : type === 'constant' ? { type: 'constant', value: '' } : { type: type as SimpleSourceType };

function nextId(list: readonly ExportProfile[]): string {
  for (let n = list.length + 1; ; n++) if (!list.some((p) => p.id === `format-${n}`)) return `format-${n}`;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportProfileSettings({
  projectId,
  initial,
  labels,
}: {
  projectId: string;
  initial: ExportProfile[] | null;
  labels: ExportProfileLabels;
}) {
  const router = useRouter();
  const [list, setList] = useState<ExportProfile[]>(initial ?? []);
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const touch = () => {
    setState('idle');
    setNotice(null);
  };
  const patch = (i: number, p: Partial<ExportProfile>) => {
    touch();
    setList((cur) => cur.map((x, j) => (j === i ? { ...x, ...p } : x)));
  };
  const patchColumn = (i: number, ci: number, fn: (c: ExportColumn) => ExportColumn) =>
    patch(i, { columns: list[i].columns.map((c, k) => (k === ci ? fn(c) : c)) });
  const moveColumn = (i: number, ci: number, d: -1 | 1) => {
    const cols = [...list[i].columns];
    const j = ci + d;
    if (j < 0 || j >= cols.length) return;
    [cols[ci], cols[j]] = [cols[j], cols[ci]];
    patch(i, { columns: cols });
  };

  const addProfile = () => {
    touch();
    setList((cur) => [
      ...cur,
      {
        id: nextId(cur),
        name: '',
        unit: 'char',
        regionClasses: null,
        skip: [],
        columns: [{ header: '', source: [{ type: 'text' }] }],
      },
    ]);
  };

  const applyImport = () => {
    try {
      const incoming = parseProfileJson(importText);
      const merged = [...list];
      for (const p of incoming) {
        const at = merged.findIndex((x) => x.id === p.id);
        if (at >= 0) merged[at] = p;
        else merged.push(p);
      }
      parseExportProfiles(merged); // 件数の上限など、全体の検査
      setList(merged);
      setImporting(false);
      setImportText('');
      setError(null);
      setState('idle');
      setNotice(labels.importDone.replace('{n}', String(incoming.length)));
    } catch (e) {
      setError(e instanceof ExportProfileError ? e.message : String(e));
    }
  };

  const save = async () => {
    setError(null);
    setNotice(null);
    let body: unknown[];
    try {
      body = parseExportProfiles(list).map(toPlainProfile);
    } catch (e) {
      setError(e instanceof ExportProfileError ? e.message : String(e));
      return;
    }
    setState('busy');
    try {
      await api.patch(`/projects/${projectId}`, { exportProfiles: body });
      setState('saved');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('idle');
    }
  };

  const renderSource = (i: number, ci: number, si: number, s: ExportSource, chainLen: number) => {
    const setSource = (next: ExportSource) =>
      patchColumn(i, ci, (c) => ({ ...c, source: c.source.map((x, k) => (k === si ? next : x)) }));
    return (
      <div key={si} className="flex flex-wrap items-center gap-2">
        {si > 0 && <span className="text-xs text-neutral-500">{labels.fallbackNote}</span>}
        <select
          aria-label={labels.source}
          value={s.type}
          onChange={(e) => setSource(newSource(e.target.value))}
          className={`${inputCls} sm:w-72`}
        >
          {SOURCE_GROUPS.map((g) => (
            <optgroup key={g.group} label={labels[g.group as keyof ExportProfileLabels]}>
              {g.types.map((t) => (
                <option key={t} value={t}>
                  {labels[`src_${t}` as keyof ExportProfileLabels]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {s.type === 'field' && (
          <input
            aria-label={labels.sourceFieldName}
            placeholder={labels.sourceFieldName}
            value={s.name}
            onChange={(e) => setSource({ type: 'field', name: e.target.value })}
            className={`${inputCls} sm:w-48`}
          />
        )}
        {s.type === 'constant' && (
          <input
            aria-label={labels.sourceConstant}
            placeholder={labels.sourceConstant}
            value={s.value}
            onChange={(e) => setSource({ type: 'constant', value: e.target.value })}
            className={`${inputCls} sm:w-48`}
          />
        )}
        {chainLen > 1 && (
          <button
            type="button"
            onClick={() => patchColumn(i, ci, (c) => ({ ...c, source: c.source.filter((_, k) => k !== si) }))}
            className="px-1 text-neutral-500 hover:text-red-600"
            aria-label={labels.removeColumn}
            title={labels.removeColumn}
          >
            ×
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="text-sm">
      {list.length === 0 && <p className="mt-2 text-neutral-500">{labels.empty}</p>}

      {list.map((p, i) => (
        <section key={i} className="mt-4 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
          <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
            <label className="block">
              <span className="text-xs text-neutral-500">{labels.name}</span>
              <input value={p.name} onChange={(e) => patch(i, { name: e.target.value })} className={inputCls} />
            </label>
            <label className="block">
              <span className="text-xs text-neutral-500">{labels.id}</span>
              <input value={p.id} onChange={(e) => patch(i, { id: e.target.value })} className={inputCls} title={labels.idHint} />
            </label>
            <label className="block">
              <span className="text-xs text-neutral-500">{labels.unit}</span>
              <select
                value={p.unit}
                onChange={(e) => {
                  const unit = e.target.value as ExportProfile['unit'];
                  patch(i, { unit, regionClasses: unit === 'region' ? p.regionClasses : null });
                }}
                className={inputCls}
              >
                {EXPORT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {labels[`unit_${u}`]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {p.unit === 'region' && (
            <label className="mt-2 block">
              <span className="text-xs text-neutral-500">{labels.regionClasses}</span>
              <input
                value={(p.regionClasses ?? []).join(', ')}
                onChange={(e) => {
                  const v = e.target.value.split(/[,、\n]/).map((s) => s.trim()).filter(Boolean);
                  patch(i, { regionClasses: v.length ? v : null });
                }}
                className={inputCls}
              />
              <span className="text-xs text-neutral-500">{labels.regionClassesHint}</span>
            </label>
          )}

          <fieldset className="mt-2 flex flex-wrap items-center gap-4">
            <legend className="sr-only">{labels.skip}</legend>
            <span className="text-xs text-neutral-500">{labels.skip}</span>
            {SKIP_RULES.map((r: SkipRule) => (
              <label key={r} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={p.skip.includes(r)}
                  onChange={(e) => patch(i, { skip: e.target.checked ? [...p.skip, r] : p.skip.filter((x) => x !== r) })}
                />
                {labels[`skip_${r}`]}
              </label>
            ))}
          </fieldset>

          <h4 className="mt-3 font-semibold text-neutral-700 dark:text-neutral-300">{labels.columns}</h4>
          <ul className="mt-2 space-y-2">
            {p.columns.map((c, ci) => (
              <li key={ci} className="rounded-md border border-neutral-100 p-2 dark:border-neutral-800">
                <div className="flex flex-wrap items-start gap-2">
                  <label className="block sm:w-56">
                    <span className="text-xs text-neutral-500">{labels.header}</span>
                    <input value={c.header} onChange={(e) => patchColumn(i, ci, (x) => ({ ...x, header: e.target.value }))} className={inputCls} />
                  </label>
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="text-xs text-neutral-500">{labels.source}</span>
                    {c.source.map((s, si) => renderSource(i, ci, si, s, c.source.length))}
                    {c.source.length < EXPORT_PROFILE_LIMITS.chain && (
                      <button
                        type="button"
                        onClick={() => patchColumn(i, ci, (x) => ({ ...x, source: [...x.source, { type: 'blank' }] }))}
                        className={`text-xs ${linkBtn}`}
                      >
                        + {labels.addFallback}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1 pt-4">
                    <button type="button" onClick={() => moveColumn(i, ci, -1)} disabled={ci === 0} className="px-1 disabled:opacity-30" aria-label={labels.up} title={labels.up}>
                      ↑
                    </button>
                    <button type="button" onClick={() => moveColumn(i, ci, 1)} disabled={ci === p.columns.length - 1} className="px-1 disabled:opacity-30" aria-label={labels.down} title={labels.down}>
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => patch(i, { columns: p.columns.filter((_, k) => k !== ci) })}
                      className="px-1 text-neutral-500 hover:text-red-600"
                      aria-label={labels.removeColumn}
                      title={labels.removeColumn}
                    >
                      ×
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-4">
            <button
              type="button"
              onClick={() => patch(i, { columns: [...p.columns, { header: '', source: [{ type: 'text' }] }] })}
              className={linkBtn}
            >
              + {labels.addColumn}
            </button>
            <button
              type="button"
              onClick={() => download(`${p.id}.json`, JSON.stringify(toPlainProfile(p), null, 2) + '\n')}
              className={linkBtn}
            >
              {labels.export}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(labels.removeConfirm)) {
                  touch();
                  setList((cur) => cur.filter((_, j) => j !== i));
                }
              }}
              className="text-neutral-500 hover:text-red-600"
            >
              {labels.remove}
            </button>
          </div>
        </section>
      ))}

      <div className="mt-3 flex flex-wrap gap-4">
        {list.length < EXPORT_PROFILE_LIMITS.profiles && (
          <button type="button" onClick={addProfile} className={linkBtn}>
            + {labels.add}
          </button>
        )}
        <button type="button" onClick={() => setImporting((v) => !v)} className={linkBtn}>
          {labels.import}
        </button>
      </div>

      {importing && (
        <div className="mt-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
          <p className="text-xs text-neutral-500">{labels.importHint}</p>
          <label className="mt-2 block text-xs text-neutral-500">
            {labels.importFile}
            <input
              type="file"
              accept="application/json,.json"
              className="mt-1 block"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void f.text().then(setImportText);
              }}
            />
          </label>
          <textarea
            rows={6}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            aria-label={labels.import}
            className={`${inputCls} mt-2 font-mono`}
          />
          <button
            type="button"
            onClick={applyImport}
            disabled={!importText.trim()}
            className="mt-2 rounded-md border border-neutral-300 px-2.5 py-1 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            {labels.importApply}
          </button>
        </div>
      )}

      {notice && <p className="mt-2 text-neutral-600 dark:text-neutral-400">{notice}</p>}
      {error && <p className="mt-2 text-red-700 dark:text-red-400">{error}</p>}
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={state === 'busy'}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {labels.save}
        </button>
        {state === 'saved' && <span className="text-green-700 dark:text-green-400">{labels.saved}</span>}
      </div>
    </div>
  );
}
