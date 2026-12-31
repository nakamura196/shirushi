/** When a visit counts: visible for VIEW_AFTER_MS without a break, and only once. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VIEW_AFTER_MS, waitUntilSeen } from './useRecordView';

class FakePage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  set(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

let page: FakePage;
let seen: ReturnType<typeof vi.fn<() => void>>;
const start = () => waitUntilSeen(page as unknown as Document, seen);

beforeEach(() => {
  vi.useFakeTimers();
  page = new FakePage();
  seen = vi.fn<() => void>();
});
afterEach(() => vi.useRealTimers());

describe('waitUntilSeen', () => {
  it('counts at the threshold, not before', () => {
    start();
    vi.advanceTimersByTime(VIEW_AFTER_MS - 1);
    expect(seen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('does not count when the canvas is left early', () => {
    const cancel = start();
    vi.advanceTimersByTime(VIEW_AFTER_MS / 2);
    cancel();
    page.set('visible');
    vi.advanceTimersByTime(VIEW_AFTER_MS * 2);
    expect(seen).not.toHaveBeenCalled();
  });

  it('does not count in a hidden tab, and starts over when the tab comes back', () => {
    start();
    vi.advanceTimersByTime(VIEW_AFTER_MS - 1);
    page.set('hidden');
    vi.advanceTimersByTime(VIEW_AFTER_MS * 2);
    expect(seen).not.toHaveBeenCalled();
    page.set('visible');
    vi.advanceTimersByTime(VIEW_AFTER_MS - 1);
    expect(seen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('counts once, however often the tab is switched afterwards', () => {
    start();
    vi.advanceTimersByTime(VIEW_AFTER_MS);
    page.set('hidden');
    page.set('visible');
    vi.advanceTimersByTime(VIEW_AFTER_MS * 2);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
