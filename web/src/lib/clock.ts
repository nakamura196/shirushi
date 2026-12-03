/** Clock helpers that depend on the wall clock — kept out of the pure domain. */

/** 'YYYY-MM-DD' for "today" in the given IANA timezone. */
export function todayInTz(tz: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** ISO weekday 1..7 (Mon..Sun) for a 'YYYY-MM-DD' date, matching the weekday.N keys. */
export function weekdayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return dow === 0 ? 7 : dow;
}

/** `days` 日前の時刻 (ISO)。「直近 7 日」のような期間の起点に使う。 */
export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/**
 * 画面に出す日時。**時刻帯を必ず添える** (例「10/4/2026, 2:21:00 PM GMT+3」)。
 * 時刻帯は見ている人のパソコンの設定に従うので、人によって同じ作業が違う時刻で出る。
 * 添えないと、メールや会話で伝えた時刻と画面の時刻が食い違って見える (2026-10-05)。
 */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { timeZoneName: 'short' });
}
