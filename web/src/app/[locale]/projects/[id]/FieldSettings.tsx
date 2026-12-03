'use client';

/**
 * 項目の定義（owner のみ）。史料ごと・画像ごと・1 字ごと・1 領域ごとに入れる項目を決める (migrations/0018)。
 * 設計は docs/FIELD_DEFINITIONS.md。
 *
 * **値が既に入っている項目は、項目名を変えられない。** 項目名が資料情報の値を探す鍵なので、
 * 変えると入っている値と結び付かなくなる。画面の名前を変えたいときは表示名を使う。
 */

import { useState } from 'react';

import { FIELD_LEVELS, FIELD_TYPES, type FieldDef, type FieldLevel, type FieldType, type ProjectFields } from '@/domain/fields';
import { useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';

interface Row {
  label: string;
  /** 画面では触らないが、API で入れた日本語の表示名を保存し直しで消さないために持つ。 */
  nameJa: string;
  nameEn: string;
  type: FieldType;
  options: string;
  default: string;
  required: boolean;
  hint: string;
}

type Rows = Record<FieldLevel, Row[]>;

const toRow = (d: Partial<FieldDef> & { label: string }): Row => ({
  label: d.label,
  nameJa: d.name?.ja ?? '',
  nameEn: d.name?.en ?? '',
  type: d.type ?? 'text',
  options: (d.options ?? []).join('\n'),
  default: d.default ?? '',
  required: d.required ?? false,
  hint: d.hint ?? '',
});

function toBody(rows: Rows) {
  const out: Record<FieldLevel, unknown[]> = { source: [], canvas: [], char: [], region: [], note: [] };
  for (const level of FIELD_LEVELS) {
    out[level] = rows[level].map((r) => ({
      label: r.label.trim(),
      name: r.nameJa.trim() || r.nameEn.trim() ? { ja: r.nameJa.trim(), en: r.nameEn.trim() } : null,
      type: r.type,
      options: r.type === 'choice' ? r.options.split('\n').map((s) => s.trim()).filter(Boolean) : undefined,
      default: r.type === 'flag' ? (r.default ? '1' : null) : r.default.trim() || null,
      required: r.required,
      hint: r.hint.trim() || null,
    }));
  }
  return out;
}

export interface FieldSettingsLabels {
  title: string;
  hint: string;
  levelSource: string;
  levelCanvas: string;
  levelChar: string;
  levelCharNote: string;
  levelRegion: string;
  levelRegionNote: string;
  levelNote: string;
  levelNoteNote: string;
  label: string;
  labelLocked: string;
  nameEn: string;
  type: string;
  typeText: string;
  typeLongtext: string;
  typeChoice: string;
  typeFlag: string;
  options: string;
  default: string;
  required: string;
  hintField: string;
  add: string;
  remove: string;
  up: string;
  down: string;
  fromExisting: string;
  fromExistingNone: string;
  /** `{n}` を件数に置き換える */
  inUse: string;
  needsLabel: string;
  /** `{label}` を項目名に置き換える */
  duplicate: string;
  needsOptions: string;
  save: string;
  saved: string;
  yes: string;
}

const inputCls =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900';

export function FieldSettings({
  projectId,
  initial,
  inUse,
  labels,
}: {
  projectId: string;
  initial: ProjectFields | null;
  /** 段ごとに、資料情報に既に現れる項目名と件数。1 字の段は空（第 2 段階で足す）。 */
  inUse: Record<FieldLevel, { label: string; n: number }[]>;
  labels: FieldSettingsLabels;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Rows>(() => ({
    source: (initial?.source ?? []).map(toRow),
    canvas: (initial?.canvas ?? []).map(toRow),
    char: (initial?.char ?? []).map(toRow),
    region: (initial?.region ?? []).map(toRow),
    note: (initial?.note ?? []).map(toRow),
  }));
  // 保存済みの定義の項目名。値があればこれらは改名させない（新しく足した行は自由）。
  const [savedLabels, setSavedLabels] = useState<Record<FieldLevel, Set<string>>>(() => ({
    source: new Set((initial?.source ?? []).map((d) => d.label)),
    canvas: new Set((initial?.canvas ?? []).map((d) => d.label)),
    char: new Set((initial?.char ?? []).map((d) => d.label)),
    region: new Set((initial?.region ?? []).map((d) => d.label)),
    note: new Set((initial?.note ?? []).map((d) => d.label)),
  }));
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const count = (level: FieldLevel, label: string) => inUse[level].find((x) => x.label === label)?.n ?? 0;
  const locked = (level: FieldLevel, row: Row) => savedLabels[level].has(row.label) && count(level, row.label) > 0;

  const update = (level: FieldLevel, i: number, patch: Partial<Row>) => {
    setState('idle');
    setRows((cur) => ({ ...cur, [level]: cur[level].map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  };
  const move = (level: FieldLevel, i: number, d: -1 | 1) => {
    setState('idle');
    setRows((cur) => {
      const list = [...cur[level]];
      const j = i + d;
      if (j < 0 || j >= list.length) return cur;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...cur, [level]: list };
    });
  };
  const remove = (level: FieldLevel, i: number) => {
    setState('idle');
    setRows((cur) => ({ ...cur, [level]: cur[level].filter((_, j) => j !== i) }));
  };
  const add = (level: FieldLevel, defs: (Partial<FieldDef> & { label: string })[]) => {
    setState('idle');
    setRows((cur) => {
      const have = new Set(cur[level].map((r) => r.label.trim()));
      const next = defs.filter((d) => !have.has(d.label)).map(toRow);
      return { ...cur, [level]: [...cur[level], ...next] };
    });
  };

  /** 資料情報に既に現れる項目名のうち、まだ定義していないものを足す（件数の多い順）。 */
  const addExisting = (level: FieldLevel) => {
    const have = new Set(rows[level].map((r) => r.label.trim()));
    const cands = inUse[level].filter((x) => !have.has(x.label));
    if (!cands.length) {
      setNotice(labels.fromExistingNone);
      return;
    }
    setNotice(null);
    add(level, cands.map((x) => ({ label: x.label })));
  };

  const validate = (): string | null => {
    for (const level of FIELD_LEVELS) {
      const seen = new Set<string>();
      for (const r of rows[level]) {
        const l = r.label.trim();
        if (!l) return labels.needsLabel;
        if (seen.has(l)) return labels.duplicate.replace('{label}', l);
        seen.add(l);
        if (r.type === 'choice' && !r.options.trim()) return labels.needsOptions.replace('{label}', l);
      }
    }
    return null;
  };

  const save = async () => {
    const msg = validate();
    if (msg) {
      setError(msg);
      return;
    }
    setError(null);
    setState('busy');
    try {
      await api.patch(`/projects/${projectId}`, { fields: toBody(rows) });
      setSavedLabels({
        source: new Set(rows.source.map((r) => r.label.trim())),
        canvas: new Set(rows.canvas.map((r) => r.label.trim())),
        char: new Set(rows.char.map((r) => r.label.trim())),
        region: new Set(rows.region.map((r) => r.label.trim())),
        note: new Set(rows.note.map((r) => r.label.trim())),
      });
      setState('saved');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('idle');
    }
  };

  const levelName: Record<FieldLevel, string> = {
    source: labels.levelSource,
    canvas: labels.levelCanvas,
    char: labels.levelChar,
    region: labels.levelRegion,
    note: labels.levelNote,
  };
  const typeName: Record<FieldType, string> = {
    text: labels.typeText,
    longtext: labels.typeLongtext,
    choice: labels.typeChoice,
    flag: labels.typeFlag,
  };

  return (
    <div className="text-sm">

      {FIELD_LEVELS.map((level) => (
        <section key={level} className="mt-4">
          <h4 className="font-semibold text-neutral-700 dark:text-neutral-300">{levelName[level]}</h4>
          {level === 'char' && <p className="mt-1 text-xs text-neutral-500">{labels.levelCharNote}</p>}
          {level === 'region' && <p className="mt-1 text-xs text-neutral-500">{labels.levelRegionNote}</p>}
          {level === 'note' && <p className="mt-1 text-xs text-neutral-500">{labels.levelNoteNote}</p>}
          <ul className="mt-2 space-y-2">
            {rows[level].map((r, i) => {
              const isLocked = locked(level, r);
              const n = count(level, r.label.trim());
              return (
                <li key={i} className="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_8rem]">
                    <label className="block">
                      <span className="text-xs text-neutral-500">{labels.label}</span>
                      <input
                        value={r.label}
                        disabled={isLocked}
                        title={isLocked ? labels.labelLocked : undefined}
                        onChange={(e) => update(level, i, { label: e.target.value })}
                        className={`${inputCls} disabled:opacity-60`}
                      />
                      {n > 0 && <span className="text-xs text-neutral-500">{labels.inUse.replace('{n}', String(n))}</span>}
                    </label>
                    <label className="block">
                      <span className="text-xs text-neutral-500">{labels.nameEn}</span>
                      <input value={r.nameEn} onChange={(e) => update(level, i, { nameEn: e.target.value })} className={inputCls} />
                    </label>
                    <label className="block">
                      <span className="text-xs text-neutral-500">{labels.type}</span>
                      <select
                        value={r.type}
                        onChange={(e) => update(level, i, { type: e.target.value as FieldType, default: '' })}
                        className={inputCls}
                      >
                        {FIELD_TYPES.map((ty) => (
                          <option key={ty} value={ty}>
                            {typeName[ty]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    {r.type === 'choice' ? (
                      <label className="block">
                        <span className="text-xs text-neutral-500">{labels.options}</span>
                        <textarea rows={3} value={r.options} onChange={(e) => update(level, i, { options: e.target.value })} className={inputCls} />
                      </label>
                    ) : (
                      <label className="block">
                        <span className="text-xs text-neutral-500">{labels.hintField}</span>
                        <input value={r.hint} onChange={(e) => update(level, i, { hint: e.target.value })} className={inputCls} />
                      </label>
                    )}
                    <label className="block">
                      <span className="text-xs text-neutral-500">{labels.default}</span>
                      {r.type === 'flag' ? (
                        <span className="flex items-center gap-1.5 py-1">
                          <input type="checkbox" checked={r.default === '1'} onChange={(e) => update(level, i, { default: e.target.checked ? '1' : '' })} />
                          {labels.yes}
                        </span>
                      ) : (
                        <input value={r.default} onChange={(e) => update(level, i, { default: e.target.value })} className={inputCls} />
                      )}
                    </label>
                    <div className="flex items-end gap-2 pb-1">
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={r.required} onChange={(e) => update(level, i, { required: e.target.checked })} />
                        {labels.required}
                      </label>
                      <button type="button" onClick={() => move(level, i, -1)} disabled={i === 0} className="px-1 disabled:opacity-30" aria-label={labels.up} title={labels.up}>
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => move(level, i, 1)}
                        disabled={i === rows[level].length - 1}
                        className="px-1 disabled:opacity-30"
                        aria-label={labels.down}
                        title={labels.down}
                      >
                        ↓
                      </button>
                      <button type="button" onClick={() => remove(level, i)} className="px-1 text-neutral-500 hover:text-red-600" aria-label={labels.remove} title={labels.remove}>
                        ×
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" onClick={() => add(level, [{ label: '' }])} className="text-brand-700 hover:underline dark:text-brand-400">
              + {labels.add}
            </button>
            {level !== 'char' && level !== 'region' && (
              <button type="button" onClick={() => addExisting(level)} className="text-brand-700 hover:underline dark:text-brand-400">
                + {labels.fromExisting}
              </button>
            )}
          </div>
        </section>
      ))}

      {notice && <p className="mt-2 text-neutral-500">{notice}</p>}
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
