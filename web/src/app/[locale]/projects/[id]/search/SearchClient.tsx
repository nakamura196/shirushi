'use client';

/**
 * 登録・校訂したデータを引く画面。
 *
 * 3 通りの引き方を 1 つの入力欄に集約している。字を 1 つ入れれば字形が集まり、
 * 2 つ以上入れれば語句としてコマを探し、タブを花押に替えれば人物で引ける。
 * 入力の長さで振り分けるのは API 側 (`/projects/{id}/search`) と同じ約束。
 *
 * 結果は原寸画像そのものではなく矩形の切り出しを並べる (`ShapeCrop`)。
 * IIIF 画像なら配信側で切り出せるので、何百件並べても転送量が破綻しない。
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { PROV_CHIP } from '@/components/provenanceStyle';
import { ShapeCard } from '@/components/ShapeCard';
import { ShapeCrop } from '@/components/ShapeCrop';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/client';
import { toClassId } from '@/lib/classId';
import type {
  CharShapeHit,
  KaoShapeHit,
  PhraseHit,
  Provenance,
  Source,
} from '@/storage/types';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

export interface SearchLabels {
  title: string;
  tabChar: string;
  tabKao: string;
  placeholderChar: string;
  placeholderKao: string;
  submit: string;
  clear: string;
  backToProject: string;
  allSources: string;
  provenanceAll: string;
  provenanceVerified: string;
  approvedOnly: string;
  approvedOnlyHint: string;
  inventory: string;
  inventoryHint: string;
  people: string;
  peopleEmpty: string;
  empty: string;
  loading: string;
  count: string;
  capped: string;
  cropNote: string;
  provenance: Record<Provenance, string>;
}

type Kind = 'char' | 'kao';

type SearchResponse =
  | { kind: 'char'; inventory: { text: string; count: number }[] }
  | { kind: 'char'; text: string; hits: CharShapeHit[] }
  | { kind: 'char'; text: string; phrases: PhraseHit[] }
  | { kind: 'kao'; people: { person: string; count: number }[] }
  | { kind: 'kao'; person: string; hits: KaoShapeHit[] };

/** API が返す件数の上限 (route.ts の既定と揃える)。これに達したら絞り込みを促す。 */
const LIMIT = 200;

const card =
  'block overflow-hidden rounded-md border border-neutral-200 hover:border-brand-500 dark:border-neutral-800 dark:hover:border-brand-500';
const chip =
  'rounded-md border border-neutral-300 px-2 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900';

function ProvenanceBadge({ p, labels }: { p: Provenance; labels: SearchLabels }) {
  return (
    <span className={`rounded-full border px-1.5 text-[10px] ${PROV_CHIP[p]}`}>
      {labels.provenance[p]}
    </span>
  );
}

export function SearchClient({
  projectId,
  sources,
  initial,
  kinds,
  classNames,
  labels,
}: {
  projectId: string;
  sources: Pick<Source, 'id' | 'title'>[];
  initial: { q: string; kind: Kind; provenance: string; source: string; approved: boolean };
  /**
   * 検索できる層 (migrations/0016)。**使わない層のタブは出さない。**
   * 文字を扱わないプロジェクトで「文字」タブを押せても、結果は常に 0 件で、
   * 押した人には壊れているように見える。
   */
  kinds?: readonly Kind[];
  /**
   * 領域のラベル欄の値 → 画面に出す名前 (migrations/0016 のクラス名)。
   * 検索は `p` の生値 (`face`) で行うので、**絞り込みには生値を使ったまま、
   * 見せる文字だけを差し替える**。クラスを設定していないプロジェクトでは渡らない。
   */
  classNames?: Readonly<Record<string, string>>;
  labels: SearchLabels;
}) {
  const tabs: readonly Kind[] = kinds && kinds.length ? kinds : (['char', 'kao'] as const);
  const [kind, setKind] = useState<Kind>(tabs.includes(initial.kind) ? initial.kind : tabs[0]);
  const [input, setInput] = useState(initial.q);
  /** 確定した検索語。1 文字打つたびに投げない (字形検索は重い)。 */
  const [q, setQ] = useState(initial.q);
  const [provenance, setProvenance] = useState(initial.provenance);
  const [source, setSource] = useState(initial.source);
  const [approved, setApproved] = useState(initial.approved);

  const inputRef = useRef<HTMLInputElement>(null);

  const [res, setRes] = useState<SearchResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (kind !== 'char') p.set('kind', kind);
    if (provenance) p.set('provenance', provenance);
    if (approved) p.set('approved', '1');
    if (source) p.set('source', source);
    return p.toString();
  }, [q, kind, provenance, approved, source]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setBusy(true);
      setError(null);
      try {
        const r = await api.get<SearchResponse>(
          `/projects/${projectId}/search${qs ? `?${qs}` : ''}`,
        );
        if (!cancelled) setRes(r);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    void run();

    // 結果をそのまま人に渡せるように URL に残す。履歴は増やさない。
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
    return () => {
      cancelled = true;
    };
  }, [projectId, qs]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = input.trim();
    // 表示名 (顔) で打っても、検索は生値 (face) で行う。生値で打った古いリンクもそのまま通る。
    setQ(kind === 'kao' ? toClassId(v, classNames) : v);
  };

  const pick = (v: string) => {
    setInput(v);
    setQ(v);
  };

  /** 検索語だけを空に戻す (絞り込みは残す)。字種一覧の画面に戻る。 */
  const clear = () => {
    setInput('');
    setQ('');
    inputRef.current?.focus();
  };

  /**
   * Esc でも検索語を捨てられるようにする (ボタンだけだとキーボードから戻れない)。
   *
   * **IME 変換中の Esc は拾わない。** くずし字の入力はほぼ全て IME 経由なので、
   * ここを見落とすと「変換を取り消したつもりが検索語ごと消える」ようになり、
   * 手段が増えるどころか害になる。`isComposing` は React の合成イベントには
   * 載らないので、生のイベントから見る。
   */
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    clear();
  };

  const switchKind = (k: Kind) => {
    setKind(k);
    setInput('');
    setQ('');
  };

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{labels.title}</h1>
        <Link
          href={`/projects/${projectId}`}
          className="text-sm text-neutral-500 hover:underline dark:text-neutral-400"
        >
          ← {labels.backToProject}
        </Link>
      </div>

      {/* 層が 1 つだけのプロジェクトではタブを出さない (選ぶ余地がない)。 */}
      {tabs.length > 1 && (
        <div className="mt-4 flex gap-2">
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => switchKind(k)}
              className={`${chip} ${kind === k ? 'border-brand-700 bg-brand-700 text-white hover:bg-brand-600' : ''}`}
            >
              {k === 'char' ? labels.tabChar : labels.tabKao}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="mt-3 flex flex-wrap gap-2">
        <div className="relative flex min-w-64 flex-1">
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={kind === 'char' ? labels.placeholderChar : labels.placeholderKao}
            className="w-full rounded-md border border-neutral-300 bg-transparent py-1.5 pl-3 pr-9 text-sm dark:border-neutral-700"
          />
          {(input || q) && (
            <button
              type="button"
              onClick={clear}
              title={labels.clear}
              aria-label={labels.clear}
              className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-lg leading-none text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
            >
              ×
            </button>
          )}
        </div>
        <select
          value={provenance}
          onChange={(e) => setProvenance(e.target.value)}
          className="rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700"
        >
          <option value="">{labels.provenanceAll}</option>
          <option value="verified">{labels.provenanceVerified}</option>
        </select>
        {sources.length > 1 && (
          <select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className="max-w-56 rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700"
          >
            <option value="">{labels.allSources}</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        )}
        <button
          type="submit"
          className="rounded-md bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-600"
        >
          {labels.submit}
        </button>
      </form>

      {/*
        承認は注記ではなくコマに付く印なので、出所の選択 (却下以外 / 確認済のみ) とは
        重ねて掛かる。基準は書き出し (export?approved=1) と同じ。
      */}
      <label
        title={labels.approvedOnlyHint}
        className="mt-2 inline-flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300"
      >
        <input
          type="checkbox"
          checked={approved}
          onChange={(e) => setApproved(e.target.checked)}
          className="accent-brand-700"
        />
        {labels.approvedOnly}
      </label>

      {error && (
        <p className="mt-6 rounded-md border border-red-300 px-3 py-2 text-sm text-red-600 dark:border-red-800 dark:text-red-400">
          {error}
        </p>
      )}
      {busy && <p className="mt-6 text-sm text-neutral-500">{labels.loading}</p>}

      {!busy && !error && res && (
        <Results res={res} projectId={projectId} classNames={classNames} labels={labels} onPick={pick} />
      )}
    </main>
    </div>
  );
}

function Results({
  res,
  projectId,
  classNames,
  labels,
  onPick,
}: {
  res: SearchResponse;
  projectId: string;
  classNames?: Readonly<Record<string, string>>;
  labels: SearchLabels;
  onPick: (v: string) => void;
}) {
  // --- 字種の一覧 (検索語なし) ---
  if ('inventory' in res) {
    if (res.inventory.length === 0) return <Empty labels={labels} />;
    return (
      <section className="mt-8">
        <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.inventory}</h2>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          {labels.inventoryHint}
        </p>
        <ul className="mt-4 flex flex-wrap gap-1.5">
          {res.inventory.map((c) => (
            <li key={c.text}>
              <button type="button" onClick={() => onPick(c.text)} className={`${chip} text-lg`}>
                {c.text}
                <span className="ml-1 align-middle text-[10px] text-neutral-500">{c.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  // --- 人物の一覧 (花押タブ・検索語なし) ---
  if ('people' in res) {
    if (res.people.length === 0)
      return <p className="mt-8 text-neutral-500 dark:text-neutral-400">{labels.peopleEmpty}</p>;
    return (
      <section className="mt-8">
        <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.people}</h2>
        <ul className="mt-4 flex flex-wrap gap-1.5">
          {res.people.map((p) => (
            <li key={p.person}>
              {/* 絞り込みは `p` の生値で行い (onPick)、見せる文字だけクラス名に差し替える。 */}
              <button type="button" onClick={() => onPick(p.person)} className={chip}>
                {classNames?.[p.person] ?? p.person}
                <span className="ml-1 text-[10px] text-neutral-500">{p.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  // --- 語句の一致 ---
  if ('phrases' in res) {
    if (res.phrases.length === 0) return <Empty labels={labels} />;
    return (
      <section className="mt-8">
        <Count n={res.phrases.length} labels={labels} />
        <ol className="mt-4 space-y-2">
          {res.phrases.map((p) => (
            <li key={`${p.canvasId}:${p.charIds[0]}`}>
              <Link
                href={`/canvases/${p.canvasId}?char=${p.charIds[0]}`}
                className={`flex items-center gap-3 p-2 ${card}`}
              >
                <ShapeCrop
                  imageUrl={p.imageUrl}
                  imageWidth={p.imageWidth}
                  imageHeight={p.imageHeight}
                  b={p.b}
                  size={72}
                  alt={p.match}
                />
                <div className="min-w-0">
                  <p className="truncate text-lg">
                    <span className="text-neutral-400">{p.before}</span>
                    <mark className="bg-yellow-200 px-0.5 dark:bg-yellow-500/30 dark:text-yellow-100">
                      {p.match}
                    </mark>
                    <span className="text-neutral-400">{p.after}</span>
                  </p>
                  <p className="mt-1 truncate text-xs text-neutral-500 dark:text-neutral-400">
                    {p.canvasLabel}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  // --- 字形 / 花押のグリッド ---
  const hits: (CharShapeHit | KaoShapeHit)[] = res.hits;
  if (hits.length === 0) return <Empty labels={labels} />;
  return (
    <section className="mt-8">
      <Count n={hits.length} labels={labels} />
      <ul className="mt-4 flex flex-wrap gap-2">
        {hits.map((h) => {
          const isKao = 'kaoId' in h;
          const id = isKao ? h.kaoId : h.charId;
          return (
            <li key={id}>
              <ShapeCard
                href={`/canvases/${h.canvasId}?${isKao ? 'kao' : 'char'}=${id}`}
                title={isKao ? (h.note ?? classNames?.[h.person] ?? h.person) : h.canvasLabel}
                imageUrl={h.imageUrl}
                imageWidth={h.imageWidth}
                imageHeight={h.imageHeight}
                b={h.b}
                size={96}
                alt={isKao ? (classNames?.[h.person] ?? h.person) : h.text}
              >
                <div className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
                  {isKao ? (classNames?.[h.person] ?? h.person) || '—' : h.canvasLabel}
                </div>
                <ProvenanceBadge p={h.provenance} labels={labels} />
              </ShapeCard>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">{labels.cropNote}</p>
    </section>
  );
}

const Empty = ({ labels }: { labels: SearchLabels }) => (
  <p className="mt-8 text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
);

const Count = ({ n, labels }: { n: number; labels: SearchLabels }) => (
  <p className="text-sm text-neutral-500 dark:text-neutral-400">
    {n} {labels.count}
    {n >= LIMIT && <span className="ml-2">{labels.capped}</span>}
  </p>
);
