'use client';

/**
 * A source made from a collection's listing has no canvases yet. The first time someone who can
 * edit opens it, this fetches the manifest in the browser and registers its canvases
 * (lib/register-canvases.ts, the same path as "コマを追加"), then reloads the page.
 * Nothing is written for sources nobody opens.
 */
import { useEffect, useRef, useState } from 'react';

import { useRouter } from '@/i18n/routing';
import { loadManifestCanvases, type RegisterFailure } from '@/lib/register-canvases';

export function LoadSourceCanvases({
  projectId,
  sourceId,
  manifestUrl,
  labels,
}: {
  projectId: string;
  sourceId: string;
  manifestUrl: string;
  labels: { loading: string; failed: string; failures: string };
}) {
  const router = useRouter();
  const started = useRef(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<RegisterFailure[]>([]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    loadManifestCanvases(projectId, sourceId, manifestUrl, (done, total) => setProgress({ done, total }))
      .then((f) => {
        if (f.length) setFailures(f);
        router.refresh();
      })
      .catch((e) => setError(e instanceof Error ? e.message : labels.failed));
  }, [projectId, sourceId, manifestUrl, router, labels.failed]);

  if (error) {
    return <p className="mt-2 text-sm text-red-700 dark:text-red-300">{labels.failed}: {error}</p>;
  }
  return (
    <div className="mt-2" aria-live="polite">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">{labels.loading}</p>
      {progress && (
        <>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
            <div
              className="h-full bg-brand-600 transition-all"
              style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {progress.done} / {progress.total}
          </p>
        </>
      )}
      {failures.length > 0 && (
        <p className="mt-2 text-xs text-red-700 dark:text-red-300">
          {failures.length} {labels.failures}
        </p>
      )}
    </div>
  );
}
