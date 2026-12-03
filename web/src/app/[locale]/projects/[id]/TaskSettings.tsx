'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';
import { RESERVED_SHORTCUT_KEYS } from '@/domain/task';
import {
  MAX_REGION_CLASSES,
  REGION_CLASS_COLORS,
  type LocalizedText,
  type ProjectDetectors,
  type RegionClass,
  type RejectReason,
  type TaskLayers,
} from '@/storage/types';

/**
 * 「このプロジェクトは何を注記するところか」を owner が決める画面 (migrations/0016)。
 *
 * 決めるのは 3 つ:
 *
 *   1. **使う層** — 文字（矩形＋読み＋読み順）／領域（矩形＋種類）。
 *      顔のプロジェクトで文字の道具が並んでいると、押した人が文字の層に行を作ってしまい、
 *      検索にも書き出しにも出ない注記が残る。だから使わない層は画面から消す。
 *   2. **領域の種類（クラス）** — 名前・色・1 文字ショートカット・その種類だけの却下理由。
 *      CVAT のラベル定義に相当する (docs/WHY_NOT_CVAT.md §3 C6)。
 *   3. **自動検出に使うモデル** — 以前はブラウザに覚えさせていたので、別の端末で開くと
 *      選択が既定に戻り、顔のプロジェクトで花押モデルを走らせてしまう事故が起こり得た
 *      (docs/TODO.md F 節)。
 *
 * **何も設定しなければ、これまでとまったく同じ画面のまま。** 空で保存すると
 * 「未設定」に戻る（= 両方の層 / 種類 1 つ / ブラウザ任せの検出器）。
 *
 * **入力を黙って捨てない。** 日本語の名前が空の種類、値（データに入る文字列）が空の種類、
 * 重複した値、エディタで使っているキーは、保存せずに理由を並べて示す。
 */

const EMPTY: LocalizedText = { ja: '', en: '' };

/** 画面で編集している間のクラス 1 件。保存時に `RegionClass` へ詰め直す。 */
interface DraftClass {
  id: string;
  name: LocalizedText;
  color: string;
  key: string;
  /** 空配列なら「この種類だけの理由は無し」= プロジェクト共通の却下理由を使う。 */
  reasons: RejectReason[];
}

const newDraft = (i: number): DraftClass => ({
  id: '',
  name: { ...EMPTY },
  color: REGION_CLASS_COLORS[i % REGION_CLASS_COLORS.length],
  key: '',
  reasons: [],
});

export interface TaskSettingsLabels {
  title: string;
  hint: string;
  layers: string;
  layerChars: string;
  layerRegions: string;
  layersNeedOne: string;
  classes: string;
  classesHint: string;
  classId: string;
  classIdHint: string;
  className: string;
  classColor: string;
  classKey: string;
  classReasons: string;
  classReasonsHint: string;
  addClass: string;
  removeClass: string;
  addReason: string;
  removeReason: string;
  detectors: string;
  detectorsHint: string;
  detectorChar: string;
  detectorRegion: string;
  detectorNote: string;
  detectorUnset: string;
  needsId: string;
  duplicateId: string;
  reservedKey: string;
  duplicateKey: string;
  ja: string;
  en: string;
  save: string;
  saved: string;
  needsJapanese: string;
}

export function TaskSettings({
  projectId,
  initial,
  detectorOptions,
  labels,
}: {
  projectId: string;
  initial: {
    layers: TaskLayers | null;
    regionClasses: RegionClass[] | null;
    detectors: ProjectDetectors | null;
  };
  /** 選べる検出モデル。`inference/config.ts` の登録内容をサーバ側で文言に直して渡す。 */
  detectorOptions: Record<'char' | 'region' | 'note', { id: string; label: string }[]>;
  labels: TaskSettingsLabels;
}) {
  const router = useRouter();
  const [useChars, setUseChars] = useState(initial.layers?.chars ?? true);
  const [useRegions, setUseRegions] = useState(initial.layers?.regions ?? true);
  const [classes, setClasses] = useState<DraftClass[]>(
    (initial.regionClasses ?? []).map((c, i) => ({
      id: c.id,
      name: c.name,
      color: c.color ?? REGION_CLASS_COLORS[i % REGION_CLASS_COLORS.length],
      key: c.key ?? '',
      reasons: c.reasons ?? [],
    })),
  );
  const [charDetector, setCharDetector] = useState(initial.detectors?.char ?? '');
  const [regionDetector, setRegionDetector] = useState(initial.detectors?.region ?? '');
  const [noteDetector, setNoteDetector] = useState(initial.detectors?.note ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'error'>('idle');
  const [errors, setErrors] = useState<string[]>([]);

  const touch = () => setState('idle');

  const save = async () => {
    setState('busy');
    const errs: string[] = [];

    if (!useChars && !useRegions) errs.push(labels.layersNeedOne);

    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    const out: RegionClass[] = [];
    classes.forEach((c, i) => {
      const id = c.id.trim();
      const ja = c.name.ja.trim();
      const en = c.name.en.trim();
      // 行を追加しただけで何も入れていない行は、黙って落としてよい（入力が無い）。
      if (!id && !ja && !en) return;
      const at = `${labels.classes} #${i + 1}`;
      if (!id) errs.push(`${at}: ${labels.needsId}`);
      else if (seenIds.has(id)) errs.push(`${at}: ${labels.duplicateId}`);
      if (!ja) errs.push(`${at}: ${labels.needsJapanese}`);
      const key = c.key.trim();
      if (key) {
        if (RESERVED_SHORTCUT_KEYS.includes(key)) errs.push(`${at}: ${labels.reservedKey}`);
        else if (seenKeys.has(key)) errs.push(`${at}: ${labels.duplicateKey}`);
        else seenKeys.add(key);
      }
      if (!id || !ja) return;
      seenIds.add(id);
      const reasons = c.reasons
        .map((r) => ({ ja: r.ja.trim(), en: r.en.trim() }))
        .filter((r) => {
          if (!r.ja && !r.en) return false;
          if (!r.ja) {
            errs.push(`${at} / ${labels.classReasons}: ${labels.needsJapanese}`);
            return false;
          }
          return true;
        });
      out.push({
        id,
        name: { ja, en },
        color: c.color || null,
        key: key || null,
        reasons: reasons.length ? reasons : null,
      });
    });

    if (errs.length) {
      setErrors(errs);
      setState('error');
      return;
    }
    setErrors([]);
    try {
      await api.patch(`/projects/${projectId}`, {
        // 既定（両方 ON）と同じなら未設定に戻す。持ち方を 1 つにしておくと、
        // 「既定と同じ値が入っている」と「未設定」の 2 状態を気にせずに済む。
        layers: useChars && useRegions ? null : { chars: useChars, regions: useRegions },
        regionClasses: out.length ? out : null,
        detectors:
          charDetector || regionDetector || noteDetector
            ? { char: charDetector || null, region: regionDetector || null, note: noteDetector || null }
            : null,
      });
      setState('saved');
      router.refresh();
    } catch {
      setErrors([]);
      setState('error');
    }
  };

  const input =
    'rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950';

  return (
    <div className="text-sm">

      {/* --- 1. 使う層 ----------------------------------------------------- */}
      <fieldset className="mt-4">
        <legend className="text-neutral-600 dark:text-neutral-400">{labels.layers}</legend>
        <label className="mt-1 flex items-center gap-2">
          <input
            type="checkbox"
            checked={useChars}
            onChange={(e) => {
              touch();
              setUseChars(e.target.checked);
            }}
          />
          {labels.layerChars}
        </label>
        <label className="mt-1 flex items-center gap-2">
          <input
            type="checkbox"
            checked={useRegions}
            onChange={(e) => {
              touch();
              setUseRegions(e.target.checked);
            }}
          />
          {labels.layerRegions}
        </label>
      </fieldset>

      {/* --- 2. 領域の種類 (クラス) ---------------------------------------- */}
      <div className="mt-5">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.classes}</span>
        <p className="mt-1 text-xs text-neutral-500">{labels.classesHint}</p>
        <ul className="mt-2 space-y-3">
          {classes.map((c, i) => (
            <li
              key={i}
              className="rounded-md border border-neutral-200 p-2 dark:border-neutral-800"
            >
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-neutral-500">
                  {labels.classId}
                  <input
                    type="text"
                    value={c.id}
                    onChange={(e) => {
                      touch();
                      setClasses((cur) => cur.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)));
                    }}
                    className={`mt-0.5 block w-32 ${input}`}
                  />
                </label>
                <label className="text-xs text-neutral-500">
                  {`${labels.className} (${labels.ja})`}
                  <input
                    type="text"
                    value={c.name.ja}
                    onChange={(e) => {
                      touch();
                      setClasses((cur) =>
                        cur.map((x, j) => (j === i ? { ...x, name: { ...x.name, ja: e.target.value } } : x)),
                      );
                    }}
                    className={`mt-0.5 block w-32 ${input}`}
                  />
                </label>
                <label className="text-xs text-neutral-500">
                  {`${labels.className} (${labels.en})`}
                  <input
                    type="text"
                    value={c.name.en}
                    onChange={(e) => {
                      touch();
                      setClasses((cur) =>
                        cur.map((x, j) => (j === i ? { ...x, name: { ...x.name, en: e.target.value } } : x)),
                      );
                    }}
                    className={`mt-0.5 block w-32 ${input}`}
                  />
                </label>
                <label className="text-xs text-neutral-500">
                  {labels.classColor}
                  <input
                    type="color"
                    value={c.color}
                    onChange={(e) => {
                      touch();
                      setClasses((cur) => cur.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)));
                    }}
                    className="mt-0.5 block h-8 w-12 rounded-md border border-neutral-300 dark:border-neutral-700"
                  />
                </label>
                <label className="text-xs text-neutral-500">
                  {labels.classKey}
                  <input
                    type="text"
                    maxLength={1}
                    value={c.key}
                    onChange={(e) => {
                      touch();
                      setClasses((cur) => cur.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)));
                    }}
                    className={`mt-0.5 block w-12 text-center font-mono ${input}`}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    touch();
                    setClasses((cur) => cur.filter((_, j) => j !== i));
                  }}
                  className="text-xs text-red-600 hover:underline dark:text-red-400"
                >
                  {labels.removeClass}
                </button>
              </div>
              <p className="mt-1 text-xs text-neutral-500">{labels.classIdHint}</p>

              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-neutral-500">
                  {labels.classReasons}
                </summary>
                <p className="mt-1 text-xs text-neutral-500">{labels.classReasonsHint}</p>
                {c.reasons.map((r, ri) => (
                  <div key={ri} className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={r.ja}
                      placeholder={labels.ja}
                      onChange={(e) => {
                        touch();
                        setClasses((cur) =>
                          cur.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  reasons: x.reasons.map((y, k) =>
                                    k === ri ? { ...y, ja: e.target.value } : y,
                                  ),
                                }
                              : x,
                          ),
                        );
                      }}
                      className={`w-28 ${input}`}
                    />
                    <input
                      type="text"
                      value={r.en}
                      placeholder={labels.en}
                      onChange={(e) => {
                        touch();
                        setClasses((cur) =>
                          cur.map((x, j) =>
                            j === i
                              ? {
                                  ...x,
                                  reasons: x.reasons.map((y, k) =>
                                    k === ri ? { ...y, en: e.target.value } : y,
                                  ),
                                }
                              : x,
                          ),
                        );
                      }}
                      className={`w-28 ${input}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        touch();
                        setClasses((cur) =>
                          cur.map((x, j) =>
                            j === i ? { ...x, reasons: x.reasons.filter((_, k) => k !== ri) } : x,
                          ),
                        );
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
                    touch();
                    setClasses((cur) =>
                      cur.map((x, j) => (j === i ? { ...x, reasons: [...x.reasons, { ...EMPTY }] } : x)),
                    );
                  }}
                  className="mt-2 text-xs text-brand-700 hover:underline dark:text-brand-400"
                >
                  {labels.addReason}
                </button>
              </details>
            </li>
          ))}
        </ul>
        {classes.length < MAX_REGION_CLASSES && (
          <button
            type="button"
            onClick={() => {
              touch();
              setClasses((cur) => [...cur, newDraft(cur.length)]);
            }}
            className="mt-2 text-xs text-brand-700 hover:underline dark:text-brand-400"
          >
            {labels.addClass}
          </button>
        )}
      </div>

      {/* --- 3. 自動検出に使うモデル --------------------------------------- */}
      <div className="mt-5">
        <span className="text-neutral-600 dark:text-neutral-400">{labels.detectors}</span>
        <p className="mt-1 text-xs text-neutral-500">{labels.detectorsHint}</p>
        <div className="mt-2 flex flex-wrap gap-4">
          <label className="text-xs text-neutral-500">
            {labels.detectorChar}
            <select
              value={charDetector}
              onChange={(e) => {
                touch();
                setCharDetector(e.target.value);
              }}
              className={`mt-0.5 block ${input}`}
            >
              <option value="">{labels.detectorUnset}</option>
              {detectorOptions.char.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-neutral-500">
            {labels.detectorRegion}
            <select
              value={regionDetector}
              onChange={(e) => {
                touch();
                setRegionDetector(e.target.value);
              }}
              className={`mt-0.5 block ${input}`}
            >
              <option value="">{labels.detectorUnset}</option>
              {detectorOptions.region.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          {detectorOptions.note.length > 0 && (
            <label className="text-xs text-neutral-500">
              {labels.detectorNote}
              <select
                value={noteDetector}
                onChange={(e) => {
                  touch();
                  setNoteDetector(e.target.value);
                }}
                className={`mt-0.5 block ${input}`}
              >
                <option value="">{labels.detectorUnset}</option>
                {detectorOptions.note.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {errors.length > 0 && (
        <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-red-600 dark:text-red-400">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex items-center gap-3">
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
