'use client';

import { useState } from 'react';
import { api } from '@/lib/client';
import type { Visibility } from '@/storage/types';

export function VisibilitySelect({
  projectId,
  value,
  labels,
}: {
  projectId: string;
  value: Visibility;
  labels: { label: string; private: string; public: string };
}) {
  const [v, setV] = useState<Visibility>(value);
  const [busy, setBusy] = useState(false);

  const change = async (next: Visibility) => {
    setV(next);
    setBusy(true);
    try {
      await api.patch(`/projects/${projectId}`, { visibility: next });
    } catch {
      setV(value); // 失敗したら元に戻す
    } finally {
      setBusy(false);
    }
  };

  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="text-neutral-600 dark:text-neutral-400">{labels.label}</span>
      <select
        value={v}
        disabled={busy}
        onChange={(e) => void change(e.target.value as Visibility)}
        className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
      >
        <option value="private">{labels.private}</option>
        <option value="public">{labels.public}</option>
      </select>
    </label>
  );
}
