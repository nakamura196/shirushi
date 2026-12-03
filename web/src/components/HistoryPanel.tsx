'use client';

/**
 * 編集履歴の表示 (docs/COLLABORATION.md §1)。
 *
 * **みんなで翻刻や Scripto の差分と違い、ここでは矩形そのものを並べられる。**
 * あちらは翻刻テキストの版が単位なので、出せるのは行単位の文字列 diff。
 * こちらは注記 1 件ごとに before/after の bbox を持っているので、
 * 「この字がこう直った」を画像の切り出しで見せられる。文字単位で持っている利点はここ。
 *
 * activity は追記のみなので、表示は「新しい順に読み足す」だけでよい。
 */

import { useCallback, useEffect, useState } from 'react';

import { Link } from '@/i18n/routing';
import { api } from '@/lib/client';
import { formatDateTime } from '@/lib/clock';
import type { ActivityEntry, ActivityKind, BBox } from '@/storage/types';

import { canvasHref, groupRuns, kindLabel } from './historyGroups';

export interface HistoryLabels {
  history: string;
  historyEmpty: string;
  more: string;
  loading: string;
  changedFrom: string;
  changedTo: string;
  /**
   * kind ごとの文言。位置も種類も変えずに確定した edit は `kao.confirm` / `char.confirm`
   * の文言を使う (無ければ edit の文言)。
   */
  kind: Record<string, string>;
}

/** 却下理由など。枠の記録は `nt`、差し戻しなどは `note` / `reason` に入る。 */
function noteOf(v: unknown): string | null {
  const o = v as Record<string, unknown> | null;
  if (!o) return null;
  for (const k of ['nt', 'note', 'reason']) {
    if (typeof o[k] === 'string' && o[k]) return o[k] as string;
  }
  return null;
}

/** before/after JSON から bbox を拾う。形は各 API ルートが書いた通り。 */
function boxOf(v: unknown): BBox | null {
  const b = (v as { b?: unknown } | null)?.b;
  return Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number')
    ? (b as BBox)
    : null;
}

/** char.attrs の before/after (`{a: 項目の値}`) から、変わった項目だけを「項目名・前・後」で返す。 */
function attrChanges(e: ActivityEntry): { key: string; from: string; to: string }[] {
  if (e.kind !== 'char.attrs' && e.kind !== 'kao.attrs') return [];
  const get = (v: unknown) => ((v as { a?: Record<string, string> | null } | null)?.a ?? {}) as Record<string, string>;
  const b = get(e.before);
  const a = get(e.after);
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => (b[k] ?? '') !== (a[k] ?? ''))
    .map((key) => ({ key, from: b[key] ?? '', to: a[key] ?? '' }));
}

function textOf(v: unknown): string | null {
  const o = v as Record<string, unknown> | null;
  if (!o) return null;
  for (const k of ['t', 'text', 'p', 'person']) {
    if (typeof o[k] === 'string') return o[k] as string;
  }
  return null;
}

/**
 * 原寸画像の一部を切り出して表示する。`background-position` で拡大した画像を
 * ずらすだけなので、切り出しのために画像を再取得しない (履歴 1 件ごとに
 * fetch すると 50 件で 50 回叩くことになる)。
 */
function Crop({ src, box, w, h, size = 44 }: { src: string; box: BBox; w: number; h: number; size?: number }) {
  const [x1, y1, x2, y2] = box;
  const bw = Math.max(1, x2 - x1);
  const bh = Math.max(1, y2 - y1);
  const scale = size / Math.max(bw, bh);
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded border border-neutral-300 bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${src})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${w * scale}px ${h * scale}px`,
        backgroundPosition: `${-(x1 + bw / 2) * scale + size / 2}px ${-(y1 + bh / 2) * scale + size / 2}px`,
      }}
    />
  );
}

export function HistoryPanel({
  scope,
  id,
  imageUrl,
  fallbackImageUrl,
  imageWidth,
  imageHeight,
  refId,
  title,
  limit,
  excludeKinds,
  labels,
}: {
  /** コマ単位か、プロジェクト全体か */
  scope: 'canvas' | 'project';
  id: string;
  /** 切り出し表示に使う。プロジェクト全体の履歴では画像が定まらないので省略 */
  imageUrl?: string;
  /**
   * 直接読めなかったときの取り寄せ先 (画像プロキシ)。編集画面の画像と同じく、まず直接読む。
   * プロキシは許可したホストしか通さないので、先にプロキシを使うと
   * 許可していない画像サーバ (カイロの写真など) で切り出しが空になっていた (2026-09-29)。
   */
  fallbackImageUrl?: string | null;
  imageWidth?: number;
  imageHeight?: number;
  /** 注記 1 件 (選んだ枠) の履歴だけにする。コマ単位のときだけ効く */
  refId?: string | null;
  /** 見出しを変えるとき (「この枠の履歴」など)。省略すれば labels.history */
  title?: string;
  /**
   * 最新の何件だけを出すか。指定すると「さらに読む」を出さない
   * (プロジェクトの画面の「最近の作業」。全部は確認待ちの画面の履歴で見る)。
   */
  limit?: number;
  /** この種類の記録を出さない (プロジェクトの「最近の作業」で一括投入を外す) */
  excludeKinds?: readonly ActivityKind[];
  labels: HistoryLabels;
}) {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  // 初回は必ず取りに行くので、最初から busy にしておく。
  // 効果の中で同期的に setState すると連鎖レンダになる (react-hooks/set-state-in-effect)。
  const [busy, setBusy] = useState(true);

  // 配列は呼ぶ側で毎回作られるので、文字列にしてから依存に入れる。
  const exclude = excludeKinds?.join(',') ?? '';

  const fetchPage = useCallback(
    (cursor: number | null) => {
      const path = scope === 'canvas' ? `/canvases/${id}/activity` : `/projects/${id}/activity`;
      // 件数を絞る表示では、続いた同じ作業を 1 行にまとめる (groupRuns)。まとめた後で
      // limit 行になるよう、多めに読む。
      const q = new URLSearchParams({ limit: String(limit ? Math.min(limit * 6, 50) : 30) });
      if (cursor !== null) q.set('before', String(cursor));
      if (scope === 'canvas' && refId) q.set('ref', refId);
      if (scope === 'project' && exclude) q.set('exclude', exclude);
      return api.get<{ entries: ActivityEntry[]; nextBefore: number | null }>(`${path}?${q}`);
    },
    [scope, id, refId, limit, exclude],
  );

  const apply = useCallback(
    (r: { entries: ActivityEntry[]; nextBefore: number | null }, cursor: number | null) => {
      setEntries((prev) => (cursor === null ? r.entries : [...prev, ...r.entries]));
      setBefore(r.nextBefore);
      if (r.nextBefore === null) setDone(true);
      setBusy(false);
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    fetchPage(null)
      .then((r) => alive && apply(r, null))
      .catch(() => {
        // 履歴が読めなくても編集は続けられる。黙って諦める。
        if (alive) {
          setDone(true);
          setBusy(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [fetchPage, apply]);

  const loadMore = () => {
    setBusy(true);
    fetchPage(before)
      .then((r) => apply(r, before))
      .catch(() => {
        setDone(true);
        setBusy(false);
      });
  };

  // 切り出しに使う画像。CSS の背景画像は読めなくても知らせが来ないので、同じ URL を
  // Image で 1 度読んで確かめ、だめならプロキシに替える (ブラウザのキャッシュを共有するので
  // 編集画面の画像と二重に取りには行かない)。
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!imageUrl || !fallbackImageUrl) return;
    let alive = true;
    const probe = new Image();
    probe.onerror = () => alive && setFailedUrl(imageUrl);
    probe.src = imageUrl;
    return () => {
      alive = false;
    };
  }, [imageUrl, fallbackImageUrl]);
  const cropSrc = imageUrl && failedUrl === imageUrl ? (fallbackImageUrl ?? imageUrl) : imageUrl;

  const canCrop = cropSrc && imageWidth && imageHeight;

  if (limit) {
    const runs = groupRuns(entries, labels.kind).slice(0, limit);
    return (
      <section>
        <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">
          {title ?? labels.history}
        </h2>
        {runs.length === 0 && !busy && (
          <p className="mt-2 text-sm text-neutral-500">{labels.historyEmpty}</p>
        )}
        <ul className="mt-2 space-y-1">
          {runs.map((r) => (
            <li
              key={r.first.id}
              className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-500"
            >
              <span className="font-medium text-neutral-700 dark:text-neutral-300">
                {r.first.userName || '—'}
              </span>
              <span>
                {r.label}
                {r.n > 1 && ` ×${r.n}`}
              </span>
              {scope === 'project' && r.first.canvasId && r.first.canvasLabel && (
                <Link
                  href={canvasHref(r.first)}
                  className="text-brand-700 hover:underline dark:text-brand-400"
                >
                  {r.first.canvasLabel}
                </Link>
              )}
              <span>{formatDateTime(r.first.at)}</span>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section>
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{title ?? labels.history}</h2>

      {entries.length === 0 && !busy && (
        <p className="mt-2 text-sm text-neutral-500">{labels.historyEmpty}</p>
      )}

      <ul className="mt-2 space-y-3">
        {entries.map((e) => {
          const bBox = boxOf(e.before);
          const aBox = boxOf(e.after);
          const bText = textOf(e.before);
          const aText = textOf(e.after);
          const moved = bBox && aBox && bBox.join() !== aBox.join();
          const retyped = bText !== null && aText !== null && bText !== aText;

          return (
            <li
              key={e.id}
              className="border-b border-neutral-100 pb-3 text-sm last:border-0 dark:border-neutral-800"
            >
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-500">
                <span className="font-medium text-neutral-700 dark:text-neutral-300">
                  {e.userName || '—'}
                </span>
                <span>{kindLabel(e, labels.kind)}</span>
                {/* プロジェクト全体の履歴では、どの写真の話かが分からないと追えない。 */}
                {scope === 'project' && e.canvasId && e.canvasLabel && (
                  <Link
                    href={canvasHref(e)}
                    className="text-brand-700 hover:underline dark:text-brand-400"
                  >
                    {e.canvasLabel}
                  </Link>
                )}
                <span>{formatDateTime(e.at)}</span>
              </div>

              {/* 1 字ごとの項目 (区分・語彙など) は、変わった項目だけ「項目名: 前 → 後」で並べる。 */}
              {attrChanges(e).map((c) => (
                <p key={c.key} className="mt-1 break-words text-xs text-neutral-700 dark:text-neutral-300">
                  {c.key}:{' '}
                  <span className="text-neutral-500 line-through">{c.from || '—'}</span>
                  {' → '}
                  <span className="font-medium">{c.to || '—'}</span>
                </p>
              ))}

              {/* 読みが変わった時は前後を並べる。文字が主役なので大きめに出す。 */}
              {retyped && (
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-lg text-neutral-500 line-through">{bText || '□'}</span>
                  <span className="text-neutral-400">→</span>
                  <span className="text-lg font-medium text-neutral-900 dark:text-neutral-100">
                    {aText || '□'}
                  </span>
                </div>
              )}

              {/* 矩形が動いた時は切り出しを 2 枚並べる。ここが文字単位アノテーション固有。 */}
              {canCrop && moved && (
                <div className="mt-1 flex items-center gap-2">
                  <Crop src={cropSrc!} box={bBox!} w={imageWidth!} h={imageHeight!} />
                  <span className="text-neutral-400">→</span>
                  <Crop src={cropSrc!} box={aBox!} w={imageWidth!} h={imageHeight!} />
                </div>
              )}

              {/* 動いていないなら 1 枚だけ。どこの話かは分かる。 */}
              {canCrop && !moved && (aBox || bBox) && !retyped && (
                <div className="mt-1">
                  <Crop src={cropSrc!} box={(aBox ?? bBox)!} w={imageWidth!} h={imageHeight!} />
                </div>
              )}

              {/* 却下理由・差し戻し理由。ここが残ることに意味がある。 */}
              {noteOf(e.after) && (
                <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                  {noteOf(e.after)}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {!done && !limit && (
        <button
          type="button"
          disabled={busy}
          onClick={loadMore}
          className="mt-3 rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          {busy ? labels.loading : labels.more}
        </button>
      )}
    </section>
  );
}
