import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/client';

/** How long the image has to be on screen before the visit counts. Shorter stops are just paging through. */
export const VIEW_AFTER_MS = 3000;

type Page = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/**
 * Calls `onSeen` once, after the page has been visible for VIEW_AFTER_MS without a break.
 * Returns the function that cancels the wait.
 */
export function waitUntilSeen(page: Page, onSeen: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', restart);
  };
  const restart = () => {
    clearTimeout(timer);
    if (page.visibilityState !== 'visible') return;
    timer = setTimeout(() => {
      cancel();
      onSeen();
    }, VIEW_AFTER_MS);
  };
  page.addEventListener('visibilitychange', restart);
  restart();
  return cancel;
}

/**
 * Records "this person has looked at this canvas" (POST /canvases/{id}/view), once per opening.
 * Waits until the image has really loaded, and counts only while the tab is visible.
 * Returns the handler for the image's load event.
 */
export function useRecordView(canvasId: string, enabled: boolean): () => void {
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const ready = enabled && loadedId === canvasId;

  useEffect(() => {
    if (!ready) return;
    return waitUntilSeen(document, () => {
      // Never disturb the work on screen: a missed record only means the visit is unknown.
      void api.post(`/canvases/${canvasId}/view`).catch(() => {});
    });
  }, [ready, canvasId]);

  return useCallback(() => setLoadedId(canvasId), [canvasId]);
}
