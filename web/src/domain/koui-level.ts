/**
 * Levels of the koui cheer-buddy. One place for the thresholds, used by the server (SQL in
 * storage/d1/kouiTally.ts, API) and by the client (CheerBuddy). Change the numbers here only.
 *
 * Only "checked rows" count (provenance fixed / rejected), cumulative per (project, user).
 * Never speed, never edits. Levels never go down: koui_level keeps a high-water mark.
 */

/** Checked rows needed for level 1, 2, ... 6. The first entry must be 0. */
export const KOUI_LEVEL_THRESHOLDS: readonly number[] = [0, 100, 500, 2000, 5000, 10000];

export const KOUI_MAX_LEVEL = KOUI_LEVEL_THRESHOLDS.length;

export type KouiCharacter = 'sumi' | 'fude' | 'shu';
export const KOUI_CHARACTERS: readonly KouiCharacter[] = ['sumi', 'fude', 'shu'];

/** Level (1..6) reached by `checked` rows. */
export function levelOf(checked: number): number {
  let level = 1;
  KOUI_LEVEL_THRESHOLDS.forEach((t, i) => {
    if (checked >= t) level = i + 1;
  });
  return level;
}

/** Rows needed for the next level, or null at the top. */
export function nextThreshold(level: number): number | null {
  return KOUI_LEVEL_THRESHOLDS[level] ?? null;
}

/** SQL expression giving the level for an integer expression (built from the thresholds above). */
export function levelCaseSql(expr: string): string {
  const whens = KOUI_LEVEL_THRESHOLDS.map((t, i) => [t, i + 1] as const)
    .slice(1)
    .reverse()
    .map(([t, lv]) => `WHEN ${expr} >= ${Number(t)} THEN ${lv}`)
    .join(' ');
  return `CASE ${whens} ELSE 1 END`;
}
