'use client';

/**
 * 1 字ごとの項目 (区分・語彙・代表フラグ・備考など) の入力欄。編集画面の右欄で使う。
 *
 * 項目は `projects.fields.char` (domain/fields.ts) の定義どおりに出す。ここに項目名は書かない。
 * 値は `chars.attrs` (migrations/0021, domain/charAttrs.ts) に入る。
 *
 * - `SingleCharFields` … 字を 1 つ選んだ時。欄ごとに、欄を離れた時 (選択肢・チェックは選んだ時) に保存する
 * - `BulkCharFields`   … 一覧で複数の字を選んだ時。**触った項目だけ**を、選んだ全部の字へ入れる
 *
 * **キー操作の安全。** 編集画面は V / C / K / H や Delete / Backspace / 矢印をページ全体で
 * 受けているが、入力欄・選択・テキストエリアの中で押されたキーは無視する (EditorClient の onKey)。
 * ここでは欄の中の Enter を「確定」にするだけで、変換中 (IME) の Enter は確定に使わない。
 *
 * 保存すると `onSaved` で「前の字と後の字」を返す。取り消しの手順は呼び出し側 (EditorClient) が
 * `charAttrsUndoStep` で組む。
 */

import { useEffect, useRef, useState } from 'react';

import { diffCharAttrs, type CharAttrsPatch } from '@/domain/charAttrs';
import { fieldName, FLAG_ON, type FieldDef } from '@/domain/fields';
import { api, ApiError, hotApi } from '@/lib/client';
import type { CharAnnotation, KaoAnnotation } from '@/storage/types';
import type { UndoStep } from '@/editor/undoStack';

export interface CharFieldsLabels {
  title: string;
  /** 領域（花押などの枠）を選んだ時の見出し */
  regionTitle: string;
  others: string;
  yes: string;
  choose: string;
  defaultValue: string;
  /** `{n}` に選んだ字数が入る */
  bulkTitle: string;
  bulkHint: string;
  bulkMixed: string;
  bulkApply: string;
  bulkApplying: string;
  bulkClearField: string;
  bulkWillClear: string;
  bulkJoin: string;
  bulkDeselect: string;
  /** `{n}` に変わった字数が入る */
  bulkDone: string;
  bulkNoChange: string;
  /** 一覧の上に出す、複数選択のやり方 */
  multiSelectHint: string;
}

const inputCls =
  'w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950 disabled:opacity-60';

const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : '失敗しました');

/** 変換中の Enter は漢字の確定であって、欄の確定ではない。 */
const composing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** 画面に出す値。`attrs` に無ければ ''（既定値はここに入れない）。 */
const valueOf = (c: CharAnnotation, label: string) => c.attrs?.[label] ?? '';

/**
 * 項目 1 つ分の入力部品。単独の字でも複数の字でも同じ形で使う。
 * `placeholder` は既定値や「（複数の値）」を薄く出すための文字列。
 */
function FieldInput({
  def,
  name,
  value,
  placeholder,
  mixed,
  disabled,
  labels,
  onChange,
  onCommit,
}: {
  def: FieldDef;
  name: string;
  value: string;
  placeholder: string;
  /** 複数の字で値が揃っていない（フラグの「どちらでもない」表示に使う） */
  mixed?: boolean;
  disabled?: boolean;
  labels: CharFieldsLabels;
  /** 打つたびに呼ぶ（画面内の下書きを更新する） */
  onChange: (v: string) => void;
  /** 欄を離れた時・選んだ時に呼ぶ（保存する）。値を渡すのは、選んだ直後は state がまだ古いため */
  onCommit?: (v: string) => void;
}) {
  const flagRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (flagRef.current) flagRef.current.indeterminate = !!mixed && value !== FLAG_ON;
  }, [mixed, value]);

  switch (def.type) {
    case 'longtext':
      return (
        <textarea
          aria-label={name}
          rows={2}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit?.(e.target.value)}
          className={inputCls}
        />
      );
    case 'choice':
      return (
        <select
          aria-label={name}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            onCommit?.(e.target.value);
          }}
          className={inputCls}
        >
          <option value="">{placeholder || labels.choose}</option>
          {/* 選択肢に無い値が入っていても、黙って消さずに出しておく */}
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
          <input
            ref={flagRef}
            type="checkbox"
            aria-label={name}
            checked={value === FLAG_ON}
            disabled={disabled}
            onChange={(e) => {
              const v = e.target.checked ? FLAG_ON : '';
              onChange(v);
              onCommit?.(v);
            }}
          />
          {labels.yes}
        </label>
      );
    default:
      return (
        <input
          type="text"
          aria-label={name}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit?.(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className={inputCls}
        />
      );
  }
}

/** 欄の見出しと、その下に出す例 (hint)。 */
function Row({ def, name, children }: { def: FieldDef; name: string; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <label className="mb-0.5 block text-xs text-neutral-600 dark:text-neutral-400">
        {name}
        {def.required && <span className="ml-0.5 text-amber-700 dark:text-amber-300">*</span>}
      </label>
      {children}
      {def.hint && <p className="mt-0.5 text-xs text-neutral-500">{def.hint}</p>}
    </div>
  );
}

/**
 * 字を 1 つ選んだ時の項目の欄。`key={char.id}` で字ごとに作り直す前提 (下書きを持ち越さない)。
 *
 * 下書きは「いま打っている欄」だけに持つ。保存して `char` が新しくなれば、下書きを捨てて
 * 保存された値を出す。元に戻す (Ctrl+Z) で値が変わった時も、下書きが無ければそのまま追随する。
 */
export function SingleCharFields({
  char,
  defs,
  lang,
  readOnly,
  labels,
  onSaved,
}: {
  char: CharAnnotation;
  defs: readonly FieldDef[];
  lang: 'ja' | 'en';
  readOnly: boolean;
  labels: CharFieldsLabels;
  onSaved: (updated: CharAnnotation[], before: CharAnnotation[]) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // 保存を待っている間に、同じ字へ次の保存が重ならないようにする (値の取り違えを避ける)
  const busy = useRef(false);

  const commit = async (label: string, value: string) => {
    const cur = valueOf(char, label);
    setDrafts((d) => {
      const { [label]: _drop, ...rest } = d;
      return rest;
    });
    if (value.trim() === cur) return; // 変わっていなければ送らない
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const { char: updated } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${char.id}`, {
        attrs: { [label]: value.trim() === '' ? null : value },
      });
      onSaved([updated], [char]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current = false;
    }
  };

  const known = new Set(defs.map((d) => d.label));
  const others = Object.entries(char.attrs ?? {}).filter(([k]) => !known.has(k));

  return (
    <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <h3 className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">{labels.title}</h3>
      <div className="mt-2">
        {defs.map((def) => {
          const name = fieldName(def, lang);
          const saved = valueOf(char, def.label);
          const shown = drafts[def.label] ?? saved;
          if (readOnly) {
            return (
              <div key={def.label} className="mb-1 text-sm">
                <span className="text-xs text-neutral-500">{name}: </span>
                {saved ? (
                  <span className="whitespace-pre-wrap break-words">{def.type === 'flag' ? labels.yes : saved}</span>
                ) : def.default ? (
                  <span className="text-neutral-400">{def.default}</span>
                ) : (
                  <span className="text-neutral-400">—</span>
                )}
              </div>
            );
          }
          return (
            <Row key={def.label} def={def} name={name}>
              <FieldInput
                def={def}
                name={name}
                value={shown}
                // 選択肢の空欄は「既定: ○○」と出す。既定値は保存しない（押して変えた時だけ保存）。
                placeholder={
                  def.type === 'choice' && def.default ? `${labels.defaultValue}: ${def.default}` : (def.default ?? '')
                }
                labels={labels}
                onChange={(v) => setDrafts((d) => ({ ...d, [def.label]: v }))}
                onCommit={(v) => void commit(def.label, v)}
              />
            </Row>
          );
        })}
      </div>
      {others.length > 0 && (
        <div className="mt-2 border-t border-neutral-100 pt-2 text-xs text-neutral-500 dark:border-neutral-800">
          <div className="mb-1">{labels.others}</div>
          {others.map(([k, v]) => (
            <div key={k} className="break-words">
              {k}: <span className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">{v}</span>
            </div>
          ))}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

/**
 * 領域（花押などの枠）を 1 つ選んだ時の項目の欄 (migrations/0026, `fields.region`)。
 * `SingleCharFields` の領域版。保存は `PATCH /canvases/{id}/kaos`（1 件でも ids の配列で送る）。
 * 項目だけを直すので、確認の状態（確定・却下）は変わらない。
 */
export function SingleKaoFields({
  canvasId,
  kao,
  defs,
  lang,
  readOnly,
  labels,
  onSaved,
}: {
  canvasId: string;
  kao: KaoAnnotation;
  defs: readonly FieldDef[];
  lang: 'ja' | 'en';
  readOnly: boolean;
  labels: CharFieldsLabels;
  onSaved: (updated: KaoAnnotation[]) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const valueOfKao = (label: string) => kao.attrs?.[label] ?? '';

  const commit = async (label: string, value: string) => {
    const cur = valueOfKao(label);
    setDrafts((d) => {
      const { [label]: _drop, ...rest } = d;
      return rest;
    });
    if (value.trim() === cur) return;
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const { kaos } = await api.patch<{ kaos: KaoAnnotation[] }>(`/canvases/${canvasId}/kaos`, {
        ids: [kao.id],
        attrs: { [label]: value.trim() === '' ? null : value },
      });
      onSaved(kaos);
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current = false;
    }
  };

  const known = new Set(defs.map((d) => d.label));
  const others = Object.entries(kao.attrs ?? {}).filter(([k]) => !known.has(k));

  return (
    <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <h3 className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">{labels.regionTitle}</h3>
      <div className="mt-2">
        {defs.map((def) => {
          const name = fieldName(def, lang);
          const saved = valueOfKao(def.label);
          const shown = drafts[def.label] ?? saved;
          if (readOnly) {
            return (
              <div key={def.label} className="mb-1 text-sm">
                <span className="text-xs text-neutral-500">{name}: </span>
                {saved ? (
                  <span className="whitespace-pre-wrap break-words">{def.type === 'flag' ? labels.yes : saved}</span>
                ) : def.default ? (
                  <span className="text-neutral-400">{def.default}</span>
                ) : (
                  <span className="text-neutral-400">—</span>
                )}
              </div>
            );
          }
          return (
            <Row key={def.label} def={def} name={name}>
              <FieldInput
                def={def}
                name={name}
                value={shown}
                placeholder={
                  def.type === 'choice' && def.default ? `${labels.defaultValue}: ${def.default}` : (def.default ?? '')
                }
                labels={labels}
                onChange={(v) => setDrafts((d) => ({ ...d, [def.label]: v }))}
                onCommit={(v) => void commit(def.label, v)}
              />
            </Row>
          );
        })}
      </div>
      {others.length > 0 && (
        <div className="mt-2 border-t border-neutral-100 pt-2 text-xs text-neutral-500 dark:border-neutral-800">
          <div className="mb-1">{labels.others}</div>
          {others.map(([k, v]) => (
            <div key={k} className="break-words">
              {k}: <span className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">{v}</span>
            </div>
          ))}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

/**
 * 複数の字をまとめて直す。**触った項目だけ**を送る — 触っていない項目は、
 * 字ごとに違う値のまま残る。値が揃っていない項目は「（複数の値）」と薄く出す。
 *
 * `chars` は読み順に並べて渡す（「読みをつなげる」がその順に並べるため）。
 */
export function BulkCharFields({
  canvasId,
  chars,
  defs,
  lang,
  labels,
  onApplied,
  onClear,
}: {
  canvasId: string;
  chars: readonly CharAnnotation[];
  defs: readonly FieldDef[];
  lang: 'ja' | 'en';
  labels: CharFieldsLabels;
  onApplied: (updated: CharAnnotation[], before: CharAnnotation[]) => void;
  onClear: () => void;
}) {
  // 触った項目 → 入れる値。'' は「全部空にする」。触っていない項目はキーが無い。
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  // 選ぶ字が変わったら、前の選びでの下書きは持ち越さない（別の字に誤って入れないため）。
  const key = chars.map((c) => c.id).join(',');
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setEdits({});
    setMessage(null);
  }

  const touched = Object.keys(edits);

  const apply = async () => {
    if (touched.length === 0 || busy) return;
    setBusy(true);
    setMessage(null);
    const patch: CharAttrsPatch = {};
    for (const [k, v] of Object.entries(edits)) patch[k] = v.trim() === '' ? null : v;
    try {
      const { chars: updated } = await api.patch<{ chars: CharAnnotation[] }>(`/canvases/${canvasId}/chars`, {
        ids: chars.map((c) => c.id),
        attrs: patch,
      });
      const ids = new Set(updated.map((u) => u.id));
      if (updated.length > 0) onApplied(updated, chars.filter((c) => ids.has(c.id)));
      setEdits({});
      setMessage({
        text: updated.length > 0 ? labels.bulkDone.replace('{n}', String(updated.length)) : labels.bulkNoChange,
        error: false,
      });
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mt-3 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-700 dark:bg-amber-950/20"
      onKeyDown={(e) => {
        // 欄の中の Esc は入力の取り消しではなく選択を解く合図にする。
        if (e.key === 'Escape' && !composing(e)) {
          e.preventDefault();
          onClear();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
          {labels.bulkTitle.replace('{n}', String(chars.length))}
        </h3>
        <button
          type="button"
          onClick={onClear}
          className="rounded-md border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {labels.bulkDeselect}
        </button>
      </div>
      <p className="mt-1 text-xs text-neutral-500">{labels.bulkHint}</p>

      <div className="mt-2">
        {defs.map((def) => {
          const name = fieldName(def, lang);
          const values = chars.map((c) => valueOf(c, def.label));
          const same = values.every((v) => v === values[0]);
          const isTouched = def.label in edits;
          const shown = isTouched ? edits[def.label] : same ? values[0] : '';
          const willClear = isTouched && edits[def.label].trim() === '';
          const placeholder = !same && !isTouched ? labels.bulkMixed : (def.default ?? '');
          return (
            <Row key={def.label} def={def} name={name}>
              <FieldInput
                def={def}
                name={name}
                value={shown}
                mixed={!same && !isTouched}
                placeholder={
                  def.type === 'choice' && same && def.default
                    ? `${labels.defaultValue}: ${def.default}`
                    : placeholder
                }
                labels={labels}
                onChange={(v) => setEdits((d) => ({ ...d, [def.label]: v }))}
              />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {def.type === 'text' && (
                  <button
                    type="button"
                    onClick={() => setEdits((d) => ({ ...d, [def.label]: chars.map((c) => c.text).join('') }))}
                    className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    {labels.bulkJoin}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEdits((d) => ({ ...d, [def.label]: '' }))}
                  className="rounded border border-neutral-300 px-1.5 py-0.5 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  {labels.bulkClearField}
                </button>
                {willClear && <span className="text-xs text-amber-700 dark:text-amber-300">{labels.bulkWillClear}</span>}
              </div>
            </Row>
          );
        })}
      </div>

      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void apply()}
          disabled={touched.length === 0 || busy}
          className="rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {busy ? labels.bulkApplying : labels.bulkApply}
        </button>
        {message && (
          <span
            role="status"
            className={`text-xs ${message.error ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}
          >
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}

/**
 * 項目の値の変更を取り消す・やり直す手順 (editor/undoStack.ts の 1 手)。
 *
 * 字ごとに「元の値」が違うので、**元に戻すための変更が同じ字どうしをまとめて**送る
 * （500 字を直しても、元の値が 3 通りなら 3 回）。`apply` は返ってきた字を画面へ反映する。
 * 字が消えている・別のコマの字になっている時は API が 400 を返し、スタックへ戻される。
 */
export function charAttrsUndoStep(
  canvasId: string,
  before: readonly CharAnnotation[],
  after: readonly CharAnnotation[],
  apply: (updated: CharAnnotation[]) => void,
): UndoStep {
  const run = async (from: readonly CharAnnotation[], to: readonly CharAnnotation[]) => {
    const target = new Map(to.map((c) => [c.id, c]));
    const groups = new Map<string, { ids: string[]; patch: CharAttrsPatch }>();
    for (const c of from) {
      const t = target.get(c.id);
      if (!t) continue;
      const patch = diffCharAttrs(c.attrs, t.attrs);
      if (Object.keys(patch).length === 0) continue;
      const k = JSON.stringify(patch);
      const g = groups.get(k) ?? { ids: [], patch };
      g.ids.push(c.id);
      groups.set(k, g);
    }
    for (const g of groups.values()) {
      for (let i = 0; i < g.ids.length; i += 500) {
        const { chars } = await api.patch<{ chars: CharAnnotation[] }>(`/canvases/${canvasId}/chars`, {
          ids: g.ids.slice(i, i + 500),
          attrs: g.patch,
        });
        apply(chars);
      }
    }
  };
  return {
    undo: () => run(after, before),
    redo: () => run(before, after),
  };
}
