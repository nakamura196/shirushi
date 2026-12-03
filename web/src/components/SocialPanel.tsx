'use client';

/**
 * コメントとあっぱれ (docs/COLLABORATION.md §3.3・§5-5)。
 *
 * みんなで翻刻の「編集コメント」「添削希望」に当たるものだが、単位が違う。
 * あちらはコマ 1 枚の翻刻テキストに紐づき、こちらは**注記 1 件を名指しできる**。
 * 「この字が読めない」を字そのものに刺せるのが、文字単位で持っている利点。
 *
 * **あっぱれは点にならない。** 数を出すだけで、貢献の集計には一切入らない (§3.3)。
 * 点にすると相互に押し合う談合が起き、ランキングが機能しなくなる。
 */

import { useEffect, useState } from 'react';

import { api } from '@/lib/client';
import { MARK_KINDS, type Comment, type MarkCount, type MarkKind, type MarkTarget } from '@/storage/types';

export interface SocialLabels {
  comments: string;
  empty: string;
  placeholder: string;
  post: string;
  asksHelp: string;
  asksHelpHint: string;
  onSelection: string;
  onCanvas: string;
  resolve: string;
  reopen: string;
  resolved: string;
  remove: string;
  markExemplar: string;
  markSecond: string;
  markNote: string;
  loading: string;
  readOnly: string;
}

export interface SocialSelection {
  kind: 'char' | 'kao';
  id: string;
  /** 表示用 (読み / 人物名)。無ければ矩形だけ */
  label?: string;
}

const btn =
  'rounded-md border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';

export function SocialPanel({
  canvasId,
  selection,
  canWrite,
  labels,
}: {
  canvasId: string;
  /** 選択中の注記。あればコメントとあっぱれの宛先になる */
  selection: SocialSelection | null;
  /** メンバーでなければ読むだけ (公開プロジェクトを見ているだけの人) */
  canWrite: boolean;
  labels: SocialLabels;
}) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [marks, setMarks] = useState<MarkCount[]>([]);
  const [draft, setDraft] = useState('');
  const [asksHelp, setAsksHelp] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const [c, p] = await Promise.all([
          api.get<{ comments: Comment[] }>(`/canvases/${canvasId}/comments`),
          api.get<{ marks: MarkCount[] }>(`/canvases/${canvasId}/marks`),
        ]);
        if (alive) {
          setComments(c.comments);
          setMarks(p.marks);
        }
      } catch {
        // 会話が読めなくても校訂は続けられる。黙って空にする
        if (alive) setComments([]);
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [canvasId]);

  const target: { kind: MarkTarget; id: string } = selection
    ? { kind: selection.kind, id: selection.id }
    : { kind: 'canvas', id: canvasId };

  const markOf = (kind: MarkKind) =>
    marks.find((m) => m.targetKind === target.kind && m.targetId === target.id && m.kind === kind);

  const toggleMark = async (kind: MarkKind) => {
    setBusy(true);
    try {
      const r = await api.post<{ marked: boolean; count: number }>(`/canvases/${canvasId}/marks`, {
        targetKind: target.kind,
        targetId: target.id,
        kind,
      });
      setMarks((prev) => [
        ...prev.filter(
          (m) => !(m.targetKind === target.kind && m.targetId === target.id && m.kind === kind),
        ),
        { targetKind: target.kind, targetId: target.id, kind, count: r.count, mine: r.marked },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const post = async () => {
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    try {
      const r = await api.post<{ comment: Comment }>(`/canvases/${canvasId}/comments`, {
        body,
        asksHelp,
        ...(selection ? { targetKind: selection.kind, targetId: selection.id } : {}),
      });
      setComments((prev) => [...(prev ?? []), r.comment]);
      setDraft('');
      setAsksHelp(false);
    } finally {
      setBusy(false);
    }
  };

  const setResolved = async (c: Comment, resolved: boolean) => {
    const r = await api.patch<{ comment: Comment }>(`/comments/${c.id}`, { resolved });
    setComments((prev) => (prev ?? []).map((x) => (x.id === c.id ? r.comment : x)));
  };

  const remove = async (c: Comment) => {
    await api.del(`/comments/${c.id}`);
    // Deleting a root deletes its replies too (server side)
    setComments((prev) => (prev ?? []).filter((x) => x.id !== c.id && x.parentId !== c.id));
  };

  // Roots in time order, each followed by its replies (one level, indented).
  const ordered = (() => {
    const all = comments ?? [];
    const ids = new Set(all.map((x) => x.id));
    const out: Comment[] = [];
    for (const root of all.filter((x) => !x.parentId || !ids.has(x.parentId))) {
      out.push(root);
      out.push(...all.filter((x) => x.parentId === root.id));
    }
    return out;
  })();

  return (
    <div>
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.comments}</h2>

      {/* 印。宛先は選択中の注記、無ければコマ全体。
          **「褒める」ではなく作業に効く 2 つ**に分けてある (migration 0011):
            手本 = 見本として残す / 追認 = 他の人の判断への同意 (ダブルチェックの軽い版) */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {(MARK_KINDS as readonly MarkKind[]).map((k) => {
          const m = markOf(k);
          const on = k === 'exemplar'
            ? 'border-accent-500 text-amber-700 dark:text-accent-400'
            : 'border-ok text-ok';
          return (
            <button
              key={k}
              type="button"
              onClick={() => toggleMark(k)}
              disabled={!canWrite || busy}
              className={`${btn} ${m?.mine ? on : ''}`}
              title={labels.markNote}
            >
              {k === 'exemplar' ? '★' : '✓'} {k === 'exemplar' ? labels.markExemplar : labels.markSecond}{' '}
              {m?.count ?? 0}
            </button>
          );
        })}
        <span className="truncate text-xs text-neutral-500 dark:text-neutral-400">
          {selection ? `${labels.onSelection}${selection.label ? ` (${selection.label})` : ''}` : labels.onCanvas}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{labels.markNote}</p>

      {comments === null ? (
        <p className="mt-3 text-sm text-neutral-500">{labels.loading}</p>
      ) : comments.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {ordered.map((c) => (
            <li
              key={c.id}
              className={`rounded-md border p-2 text-sm ${c.parentId ? 'ml-5' : ''} ${
                c.asksHelp && !c.resolvedAt
                  ? 'border-amber-500/60'
                  : 'border-neutral-200 dark:border-neutral-800'
              } ${c.resolvedAt ? 'opacity-60' : ''}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-xs text-neutral-500 dark:text-neutral-400">
                  {c.userName || '—'}
                  {c.targetKind && ` · ${labels.onSelection}`}
                  {c.asksHelp && ` · ${labels.asksHelp}`}
                  {c.resolvedAt && ` · ${labels.resolved}`}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
              {c.resolution && (
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{c.resolution}</p>
              )}
              {canWrite && (
                <div className="mt-1 flex gap-2">
                  {!c.parentId && (
                    <button
                      type="button"
                      onClick={() => setResolved(c, !c.resolvedAt)}
                      className="text-xs text-neutral-500 hover:underline"
                    >
                      {c.resolvedAt ? labels.reopen : labels.resolve}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => remove(c)}
                    className="text-xs text-neutral-500 hover:underline"
                  >
                    {labels.remove}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canWrite ? (
        <div className="mt-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={labels.placeholder}
            rows={3}
            className="w-full rounded-md border border-neutral-300 bg-transparent p-2 text-sm dark:border-neutral-700"
          />
          <div className="mt-1 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={asksHelp}
                onChange={(e) => setAsksHelp(e.target.checked)}
              />
              {labels.asksHelp}
            </label>
            <button type="button" onClick={post} disabled={busy || !draft.trim()} className={btn}>
              {labels.post}
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            {labels.asksHelpHint}
          </p>
        </div>
      ) : (
        <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">{labels.readOnly}</p>
      )}
    </div>
  );
}
