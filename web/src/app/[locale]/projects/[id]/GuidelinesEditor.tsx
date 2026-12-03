'use client';

import { useState } from 'react';

import { Guidelines } from '@/components/Guidelines';
import { api } from '@/lib/client';

/**
 * 作業方針の編集（owner だけ）。
 *
 * **書いたものがどう出るかを、保存する前に見せる。** 規約は書きっぱなしになりやすく、
 * 「箇条書きのつもりが 1 段落になっていた」に後から気づいても直されない。
 * 編集中は入力欄と表示を並べる。
 *
 * 作業方針のページ（/projects/[id]/guidelines）に置く。見出しはページが持つので、
 * ここでは本文だけを描く。
 */
export function GuidelinesEditor({
  projectId,
  initial,
  labels,
}: {
  projectId: string;
  initial: string;
  labels: {
    title: string;
    edit: string;
    save: string;
    cancel: string;
    placeholder: string;
    empty: string;
    preview: string;
    hint: string;
  };
}) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/projects/${projectId}`, { guidelines: draft });
      setSaved(draft);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <div>
        <Guidelines markdown={saved} title={labels.title} emptyHint={labels.empty} bare />
        <button
          type="button"
          onClick={() => {
            setDraft(saved);
            setEditing(true);
          }}
          className="mt-6 rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {labels.edit}
        </button>
      </div>
    );
  }

  return (
    <div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">{labels.hint}</p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={14}
          placeholder={labels.placeholder}
          className="w-full rounded-md border border-neutral-300 bg-transparent p-3 font-mono text-sm dark:border-neutral-700"
        />
        <div>
          <p className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">{labels.preview}</p>
          <div className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
            <Guidelines markdown={draft} title={labels.title} emptyHint={labels.empty} bare />
          </div>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {labels.save}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700"
        >
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}
