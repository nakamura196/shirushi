'use client';

/**
 * 注記の一覧サイドバー (CVAT の Objects sidebar, docs/WHY_NOT_CVAT.md §3 C5)。
 *
 * 文字・花押を種類と出所で絞り、クリックで選んで画面中央に寄せる。非表示・ロックは
 * **この画面だけの一時的な状態**で、サーバには保存しない (コマを開き直すと元に戻る)。
 * 隠す/ロックは「一時的に邪魔なものを避ける」ための道具であって、校訂の結果ではないため。
 */
import { useMemo, useState } from 'react';

import type { Selection } from './CanvasStage';
import type { BBox, CharAnnotation, KaoAnnotation, Provenance } from '@/storage/types';
import { reviewOrder } from './reviewOrder';

export interface AnnotationListLabels {
  title: string;
  kindAll: string;
  kindChar: string;
  kindKao: string;
  provenanceAll: string;
  provenance: Record<string, string>;
  empty: string;
  hide: string;
  show: string;
  lock: string;
  unlock: string;
  count: string;
}

type Kind = 'all' | 'char' | 'kao';
type ProvFilter = 'all' | Provenance;

interface Row {
  sel: Selection;
  b: BBox;
  label: string;
  provenance: Provenance;
  /** 領域の枠の色 (migrations/0016 のクラスの色)。無ければ印を出さない。 */
  color?: string;
}

/** 行頭の状態の印。確認済み = ✓、未確認 (自動・取り込み) = ○、却下は文言が ✕ で始まるので空。 */
export function statusMark(p: Provenance): string {
  return p === 'fixed' ? '✓' : p === 'rejected' ? '' : '○';
}

/** 一覧の行を組む。表示の決まりを試験できるように公開してある。 */
export function toRows(
  chars: CharAnnotation[],
  kaos: KaoAnnotation[],
  classColors?: Readonly<Record<string, string>>,
  unnamed?: string,
): Row[] {
  const a: Row[] = chars.map((c) => ({
    sel: { kind: 'char', id: c.id },
    b: c.b,
    label: c.text || '□',
    provenance: c.provenance,
  }));
  // 枠は確かめる順 (機械が「違う」と言ったものが先)。Tab / Enter で送る順と同じ。
  const b: Row[] = reviewOrder(kaos).map((k) => {
    // ラベルは「クラス名 or 属性値」。複数クラスなら呼び出し側がクラス名に直した値を渡す。
    const value = k.person || (unnamed ?? '（人物未入力）');
    return {
      sel: { kind: 'kao', id: k.id } as const,
      b: k.b,
      /*
       * 却下した行も、入力してあった値を併記する。
       *
       * 理由だけ (`✕ 草名`) にしていたため、**人物名を入れた直後に却下理由を押すと
       * 「入力が消えた」ように見えていた**（実際にはデータに残っている）。
       * 却下は「この枠をこう見立てたが、実際は違った」という判断なので、
       * 見立ての中身も残して出す。
       */
      label:
        k.provenance === 'rejected'
          ? [`✕ ${k.note ?? ''}`.trim(), k.person ? `（${k.person}）` : ''].filter(Boolean).join(' ')
          : value,
      provenance: k.provenance,
      color: k.provenance === 'rejected' ? undefined : classColors?.[k.person],
    };
  });
  return [...a, ...b];
}

export function AnnotationListPanel({
  chars,
  kaos,
  selection,
  hiddenIds,
  lockedIds,
  onSelect,
  onToggleHide,
  onToggleLock,
  layers,
  classColors,
  unnamedRegion,
  regionMark,
  labels,
}: {
  chars: CharAnnotation[];
  kaos: KaoAnnotation[];
  selection: Selection | null;
  hiddenIds: ReadonlySet<string>;
  lockedIds: ReadonlySet<string>;
  onSelect: (sel: Selection) => void;
  onToggleHide: (sel: Selection) => void;
  onToggleLock: (sel: Selection) => void;
  /**
   * 使う層 (migrations/0016)。**使わない層は種類の絞り込みに出さない。**
   * 顔プロジェクトで「文字」を選べても、選んだ結果は常に 0 件で、
   * 選んだ人には壊れているように見える。
   */
  layers?: { chars: boolean; regions: boolean };
  /** `kaos.person` ごとの色。一覧の行頭に小さな印として出す。 */
  classColors?: Readonly<Record<string, string>>;
  /** ラベル欄が空の領域に出す文字列。複数クラスなら「種類未選択」相当を渡す。 */
  unnamedRegion?: string;
  /**
   * 領域の行の頭に出す 1 文字の印。**既定は「花」のまま** — 何も設定していない
   * プロジェクトの一覧の見た目を変えないため。複数クラスなら「枠」等を渡す。
   */
  regionMark?: string;
  labels: AnnotationListLabels;
}) {
  const [kind, setKind] = useState<Kind>('all');
  const [prov, setProv] = useState<ProvFilter>('all');
  const useChars = layers?.chars !== false;
  const useRegions = layers?.regions !== false;

  const rows = useMemo(() => {
    let r = toRows(chars, kaos, classColors, unnamedRegion);
    if (kind !== 'all') r = r.filter((x) => x.sel.kind === kind);
    if (prov !== 'all') r = r.filter((x) => x.provenance === prov);
    return r;
  }, [chars, kaos, kind, prov, classColors, unnamedRegion]);

  const provOptions: ProvFilter[] = ['all', 'auto', 'imported', 'fixed', 'rejected'];

  return (
    <section>
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.title}</h2>

      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {/* 層が 1 つしかないプロジェクトでは、種類の絞り込みそのものを出さない。 */}
        {useChars && useRegions && (
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
            className="rounded-md border border-neutral-300 px-1.5 py-1 dark:border-neutral-700 dark:bg-neutral-900"
            aria-label={labels.kindAll}
          >
            <option value="all">{labels.kindAll}</option>
            <option value="char">{labels.kindChar}</option>
            <option value="kao">{labels.kindKao}</option>
          </select>
        )}
        <select
          value={prov}
          onChange={(e) => setProv(e.target.value as ProvFilter)}
          className="rounded-md border border-neutral-300 px-1.5 py-1 dark:border-neutral-700 dark:bg-neutral-900"
          aria-label={labels.provenanceAll}
        >
          {provOptions.map((p) => (
            <option key={p} value={p}>
              {p === 'all' ? labels.provenanceAll : labels.provenance[p]}
            </option>
          ))}
        </select>
        <span className="self-center text-neutral-500">{labels.count.replace('{n}', String(rows.length))}</span>
      </div>

      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-neutral-500">{labels.empty}</p>
      ) : (
        <ul data-testid="annotation-list" className="mt-2 max-h-64 space-y-0.5 overflow-y-auto text-sm">
          {rows.map((r) => {
            const active = selection?.kind === r.sel.kind && selection.id === r.sel.id;
            const hidden = hiddenIds.has(r.sel.id);
            const locked = lockedIds.has(r.sel.id);
            return (
              <li
                key={`${r.sel.kind}:${r.sel.id}`}
                className={`flex items-center gap-1 rounded px-1.5 py-1 ${
                  active ? 'bg-brand-50 dark:bg-brand-950' : 'hover:bg-neutral-50 dark:hover:bg-neutral-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(r.sel)}
                  className={`flex-1 truncate text-left ${hidden ? 'text-neutral-400 line-through' : ''}`}
                  title={labels.provenance[r.provenance] ?? r.provenance}
                >
                  {/* 状態の印。以前は行の見た目が状態で変わらず、「正しい」を押しても
                      一覧では何も起きないように見えた (2026-09-28)。
                      確認済み = ✓、未確認 (自動・取り込み) = ○。却下は行の文言が ✕ で始まる。 */}
                  <span
                    aria-hidden
                    data-status={r.provenance}
                    className={`mr-1 inline-block w-3 text-center text-xs ${
                      r.provenance === 'fixed' ? 'font-bold text-emerald-700 dark:text-emerald-400' : 'text-neutral-400'
                    }`}
                  >
                    {statusMark(r.provenance)}
                  </span>
                  {/* クラスに色があれば行頭に小さな印を出す (画像の上の枠と同じ色)。 */}
                  {r.color && (
                    <span
                      aria-hidden
                      className="mr-1 inline-block h-2 w-2 rounded-sm align-middle"
                      style={{ background: r.color }}
                    />
                  )}
                  <span className="mr-1 text-xs text-neutral-400">
                    {r.sel.kind === 'char' ? '字' : (regionMark ?? '花')}
                  </span>
                  {r.label}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleHide(r.sel)}
                  aria-pressed={hidden}
                  title={hidden ? labels.show : labels.hide}
                  className="rounded px-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-700"
                >
                  {hidden ? '🙈' : '👁'}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLock(r.sel)}
                  aria-pressed={locked}
                  title={locked ? labels.unlock : labels.lock}
                  className="rounded px-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-700"
                >
                  {locked ? '🔒' : '🔓'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
