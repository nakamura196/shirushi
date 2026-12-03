/**
 * Which build the browser is running: the commit and the time `spa:build` ran (vite.config.ts bakes them in).
 * Shown in the footer and in the koui menu, so a report from a phone can say which version it saw
 * (2026-11-18: an iPhone-only bug, where we first had to rule out a stale cached page).
 * Empty under Next and in tests, where nothing is baked in; callers then show nothing.
 */
export const BUILD_SHA = (process.env.NEXT_PUBLIC_BUILD_SHA ?? '').slice(0, 7);
export const BUILD_TIME = process.env.NEXT_PUBLIC_BUILD_TIME ?? '';

/** "a1b2c3d · 2026-11-19 03:40 UTC", or '' when not baked in. */
export const buildLabel = (): string => [BUILD_SHA, BUILD_TIME].filter(Boolean).join(' · ');
