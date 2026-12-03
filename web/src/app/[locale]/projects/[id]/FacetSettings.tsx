'use client';

import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';

/**
 * 史料一覧の絞り込みに使う項目を選ぶ（owner のみ）。
 *
 * 候補は、このプロジェクトの史料の書誌メタデータに実際に現れる項目名。
 * 選んだ順に一覧の絞り込み欄が並ぶ。
 */
export function FacetSettings({
  projectId,
  initial,
  candidates,
  labels,
}: {
  projectId: string;
  initial: string[];
  candidates: { label: string; n: number }[];
  labels: { title: string; hint: string; save: string; saved: string; sources: string };
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(initial);
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'error'>('idle');

  const toggle = (label: string) => {
    setState('idle');
    setSelected((cur) => (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]));
  };

  const save = async () => {
    setState('busy');
    try {
      await api.patch(`/projects/${projectId}`, { facets: selected });
      setState('saved');
      router.refresh();
    } catch {
      setState('error');
    }
  };

  return (
    <div className="text-sm">
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {candidates.map((c) => {
          const order = selected.indexOf(c.label);
          return (
            <label key={c.label} className="flex items-center gap-1.5">
              <input type="checkbox" checked={order >= 0} onChange={() => toggle(c.label)} />
              <span>
                {order >= 0 && <span className="mr-1 text-brand-700 dark:text-brand-400">{order + 1}.</span>}
                {c.label}
                <span className="ml-1 text-neutral-500 dark:text-neutral-400">
                  ({c.n} {labels.sources})
                </span>
              </span>
            </label>
          );
        })}
      </div>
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
        {state === 'error' && <span className="text-red-700 dark:text-red-400">!</span>}
      </div>
    </div>
  );
}
