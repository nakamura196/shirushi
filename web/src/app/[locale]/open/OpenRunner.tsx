'use client';

/**
 * /open?manifest=<url>[&canvas=<iiif canvas id>]  or  /open?collection=<url>
 *
 * The URL shape is anno's (/item?manifest=X&canvas=Y), so a redirect /item -> /open is enough.
 * Everything runs through POST /api/v1/open (idempotent). The one thing the server cannot do is
 * measure images, so when the source has no canvases yet this page registers them in the browser
 * (lib/register-canvases.ts, the same path as "コマを追加") and asks again.
 */
import { useEffect, useRef, useState } from 'react';

import { Link, useRouter } from '@/i18n/routing';
import { api, ApiError } from '@/lib/client';
import { loadManifestCanvases, type RegisterFailure } from '@/lib/register-canvases';

interface OpenManifestResponse {
  project: { id: string };
  source: { id: string };
  canvasId: string | null;
  canvasFound: boolean;
  needsCanvases: boolean;
}

export interface OpenLabels {
  signInTitle: string;
  signInBody: string;
  signIn: string;
  working: string;
  loading: string;
  failed: string;
  noCanvas: string;
  bad: string;
}

type State = { kind: 'working' } | { kind: 'signin' } | { kind: 'error'; message: string };

export function OpenRunner({
  manifest,
  collection,
  canvas,
  labels,
}: {
  manifest: string;
  collection: string;
  canvas: string;
  labels: OpenLabels;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>(manifest || collection ? { kind: 'working' } : { kind: 'error', message: labels.bad });
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Effects run twice in development; one open at a time keeps the first-use writes single.
  const started = useRef(false);

  useEffect(() => {
    if ((!manifest && !collection) || started.current) return;
    started.current = true;
    (async () => {
      try {
        if (collection) {
          const r = await api.post<{ project: { id: string } }>('/open', { collection });
          router.replace(`/projects/${r.project.id}`);
          return;
        }
        const ask = () => api.post<OpenManifestResponse>('/open', { manifest, canvas: canvas || undefined });
        let r = await ask();
        let failures: RegisterFailure[] = [];
        let total = 0;
        if (r.needsCanvases) {
          failures = await loadManifestCanvases(r.project.id, r.source.id, manifest, (done, t) => {
            total = t;
            setProgress({ done, total: t });
          });
          r = await ask();
        }
        // Say why: otherwise a manifest whose images all fail (403, CORS) only shows "no canvases".
        if (!r.canvasId) throw new Error(failures.length ? `${labels.noCanvas} (${failures.length} / ${total}: ${failures[0].reason})` : labels.noCanvas);
        router.replace(`/canvases/${r.canvasId}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) setState({ kind: 'signin' });
        else setState({ kind: 'error', message: e instanceof Error ? e.message : labels.failed });
      }
    })();
  }, [manifest, collection, canvas, router, labels]);

  return (
    <main className="px-4 py-12">
      {state.kind === 'working' && (
        <>
          <p className="text-neutral-700 dark:text-neutral-300">{progress ? labels.loading : labels.working}</p>
          {progress && (
            <div className="mt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className="h-full bg-brand-600 transition-all"
                  style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-neutral-500">
                {progress.done} / {progress.total}
              </p>
            </div>
          )}
        </>
      )}
      {state.kind === 'signin' && (
        <>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{labels.signInTitle}</h1>
          <p className="mt-4 text-neutral-700 dark:text-neutral-300">{labels.signInBody}</p>
          <Link
            href={`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
            className="mt-6 inline-block rounded-md bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            {labels.signIn}
          </Link>
        </>
      )}
      {state.kind === 'error' && (
        <>
          <h1 className="text-xl font-bold text-neutral-900 dark:text-neutral-100">{labels.failed}</h1>
          <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm break-all text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
            {state.message}
          </p>
        </>
      )}
    </main>
  );
}
