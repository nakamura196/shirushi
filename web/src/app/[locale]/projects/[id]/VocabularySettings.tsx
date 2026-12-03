'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';
import type { LocalizedText, RejectReason } from '@/storage/types';

const EMPTY: LocalizedText = { ja: '', en: '' };

/**
 * kaos 層（花押）の呼び名・属性欄・却下理由を、プロジェクトごとに書き換える（owner のみ）。
 *
 * 花押専用だった画面の文言 (2026-09 の使いやすさ評価 S-11) をここで直せるようにする。
 *
 * **日本語は必須、英語は省略可。** 英語を空のまま保存すると、英語ロケールでは日本語が
 * そのまま出る (domain/vocabulary.ts の `localize()`)。すべての欄を空にして保存すると
 * 「未設定」に戻り、花押の従来文言に戻る。
 *
 * **保存時に入力を黙って捨てない。** 日本語だけ入れた却下理由はそのまま保存する
 * （英語が空でも消さない）。英語だけ入れて日本語を空のままにした欄はエラーとして示す
 * （黙って捨てたり、黙って未設定に戻したりしない）。
 */
export function VocabularySettings({
  projectId,
  initial,
  labels,
}: {
  projectId: string;
  initial: {
    objectLabel: LocalizedText | null;
    personLabel: LocalizedText | null;
    personPlaceholder: LocalizedText | null;
    rejectReasons: RejectReason[] | null;
  };
  labels: {
    title: string;
    hint: string;
    objectLabel: string;
    personLabel: string;
    personPlaceholder: string;
    rejectReasons: string;
    rejectReasonsHint: string;
    ja: string;
    en: string;
    addReason: string;
    removeReason: string;
    save: string;
    saved: string;
    needsJapanese: string;
  };
}) {
  const router = useRouter();
  const [objectLabel, setObjectLabel] = useState<LocalizedText>(initial.objectLabel ?? EMPTY);
  const [personLabel, setPersonLabel] = useState<LocalizedText>(initial.personLabel ?? EMPTY);
  const [personPlaceholder, setPersonPlaceholder] = useState<LocalizedText>(initial.personPlaceholder ?? EMPTY);
  const [rejectReasons, setRejectReasons] = useState<RejectReason[]>(initial.rejectReasons ?? []);
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'error'>('idle');
  const [errors, setErrors] = useState<string[]>([]);

  /**
   * 1 つの欄を判定する。日本語が空なら「未設定に戻す (null)」。
   * 日本語が空で英語だけあれば「日本語が要る」エラー（黙って捨てない）。
   */
  const resolveField = (v: LocalizedText, fieldLabel: string, errs: string[]): LocalizedText | null => {
    const ja = v.ja.trim();
    const en = v.en.trim();
    if (!ja && !en) return null;
    if (!ja) {
      errs.push(`${fieldLabel}: ${labels.needsJapanese}`);
      return null;
    }
    return { ja, en };
  };

  const save = async () => {
    setState('busy');
    const errs: string[] = [];
    const patchObjectLabel = resolveField(objectLabel, labels.objectLabel, errs);
    const patchPersonLabel = resolveField(personLabel, labels.personLabel, errs);
    const patchPersonPlaceholder = resolveField(personPlaceholder, labels.personPlaceholder, errs);
    // 却下理由: 日本語がある行だけ残す。「両方空」の行（追加しただけで未入力）だけ黙って落とす。
    // 「英語だけ入っていて日本語が無い」行はエラーにする（黙って落とさない）。
    const patchRejectReasons: RejectReason[] = [];
    rejectReasons.forEach((r, i) => {
      const ja = r.ja.trim();
      const en = r.en.trim();
      if (!ja && !en) return;
      if (!ja) {
        errs.push(`${labels.rejectReasons} #${i + 1}: ${labels.needsJapanese}`);
        return;
      }
      patchRejectReasons.push({ ja, en });
    });
    if (errs.length) {
      setErrors(errs);
      setState('error');
      return;
    }
    setErrors([]);
    try {
      await api.patch(`/projects/${projectId}`, {
        objectLabel: patchObjectLabel,
        personLabel: patchPersonLabel,
        personPlaceholder: patchPersonPlaceholder,
        rejectReasons: patchRejectReasons.length ? patchRejectReasons : null,
      });
      setState('saved');
      router.refresh();
    } catch {
      setErrors([]);
      setState('error');
    }
  };

  const pairInput = (value: LocalizedText, onChange: (v: LocalizedText) => void) => (
    <div className="mt-1 flex flex-wrap gap-2">
      <label className="flex items-center gap-1.5 text-xs text-neutral-500">
        {labels.ja}
        <input
          type="text"
          value={value.ja}
          onChange={(e) => {
            setState('idle');
            onChange({ ...value, ja: e.target.value });
          }}
          className="w-40 rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"
        />
      </label>
      <label className="flex items-center gap-1.5 text-xs text-neutral-500">
        {labels.en}
        <input
          type="text"
          value={value.en}
          onChange={(e) => {
            setState('idle');
            onChange({ ...value, en: e.target.value });
          }}
          className="w-40 rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"
        />
      </label>
    </div>
  );

  return (
    <div className="text-sm">

      <div className="mt-3">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.objectLabel}</span>
        {pairInput(objectLabel, setObjectLabel)}
      </div>

      <div className="mt-3">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.personLabel}</span>
        {pairInput(personLabel, setPersonLabel)}
      </div>

      <div className="mt-3">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.personPlaceholder}</span>
        {pairInput(personPlaceholder, setPersonPlaceholder)}
      </div>

      <div className="mt-3">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.rejectReasons}</span>
        <p className="mt-1 text-xs text-neutral-500">{labels.rejectReasonsHint}</p>
        {rejectReasons.map((r, i) => (
          <div key={i} className="mt-1 flex flex-wrap items-center gap-2">
            {pairInput(r, (v) => {
              setState('idle');
              setRejectReasons((cur) => cur.map((x, j) => (j === i ? v : x)));
            })}
            <button
              type="button"
              onClick={() => {
                setState('idle');
                setRejectReasons((cur) => cur.filter((_, j) => j !== i));
              }}
              className="text-xs text-red-600 hover:underline dark:text-red-400"
            >
              {labels.removeReason}
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            setState('idle');
            setRejectReasons((cur) => [...cur, { ja: '', en: '' }]);
          }}
          className="mt-2 text-xs text-brand-700 hover:underline dark:text-brand-400"
        >
          {labels.addReason}
        </button>
      </div>

      {errors.length > 0 && (
        <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-red-600 dark:text-red-400">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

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
        {state === 'error' && errors.length === 0 && <span className="text-red-700 dark:text-red-400">!</span>}
      </div>
    </div>
  );
}
