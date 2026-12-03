'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/client';

/** 人のキー (ApiKeyRow) とプロジェクトの連携用キー (ProjectApiKeyRow) の、画面に出す分。 */
export interface KeyRowView {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  createdByName?: string | null;
}

interface Labels {
  create: string;
  namePlaceholder: string;
  shownOnce: string;
  copy: string;
  copied: string;
  revoke: string;
  empty: string;
  created: string;
  lastUsed: string;
  never: string;
  docs: string;
  /** 連携用キーのときだけ: 「発行した人」の見出し。 */
  createdBy?: string;
}

const btn =
  'rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';

/**
 * キーの発行・一覧・失効。人のキー (`/keys`) と、プロジェクトの連携用キー
 * (`/projects/{id}/keys`) の両方で使う。どちらも応答の形は同じ。
 */
export function ApiKeysPanel({
  initialKeys,
  labels,
  endpoint = '/keys',
}: {
  initialKeys: KeyRowView[];
  labels: Labels;
  endpoint?: string;
}) {
  const [keys, setKeys] = useState(initialKeys);
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ key: string; keyRow: KeyRowView }>(endpoint, { name: name.trim() });
      // 平文はこの応答でしか見られない。以後はハッシュしか残らない。
      setFresh(r.key);
      setKeys((k) => [r.keyRow, ...k]);
      setName('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '発行に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setError(null);
    try {
      const r = await api.del<{ keys: KeyRowView[] }>(`${endpoint}?id=${encodeURIComponent(id)}`);
      setKeys(r.keys);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '失効に失敗しました');
    }
  };

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={labels.namePlaceholder}
          className="min-w-48 flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        />
        <button type="button" onClick={() => void create()} disabled={busy} className={btn}>
          {labels.create}
        </button>
      </div>

      {fresh && (
        <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950">
          <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
            {labels.shownOnce}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="flex-1 rounded bg-white px-3 py-2 font-mono text-xs break-all dark:bg-neutral-900">
              {fresh}
            </code>
            <button
              type="button"
              className={btn}
              onClick={() => {
                void navigator.clipboard.writeText(fresh);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? labels.copied : labels.copy}
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {keys.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
      ) : (
        <table className="mt-6 w-full text-sm">
          <tbody>
            {keys.map((k) => (
              <tr key={k.id} className="border-b border-neutral-100 dark:border-neutral-800">
                <td className="py-2">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">
                    {k.name || '(名前なし)'}
                  </div>
                  <div className="font-mono text-xs text-neutral-500">{k.prefix}…</div>
                </td>
                <td className="py-2 text-xs text-neutral-500">
                  {labels.created}: {k.createdAt.slice(0, 10)}
                  {labels.createdBy && k.createdByName && ` (${labels.createdBy}: ${k.createdByName})`}
                  <br />
                  {labels.lastUsed}: {k.lastUsedAt ? k.lastUsedAt.slice(0, 16).replace('T', ' ') : labels.never}
                </td>
                <td className="py-2 text-right">
                  <button
                    type="button"
                    onClick={() => void revoke(k.id)}
                    className="text-sm text-red-600 hover:underline dark:text-red-400"
                  >
                    {labels.revoke}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="mt-6 text-sm">
        <a href="/api-docs" className="text-brand-600 hover:underline dark:text-blue-400">
          {labels.docs}
        </a>
      </p>
    </div>
  );
}
