/**
 * "n 分前", "n 時間前", "n 日前": elapsed time, not a clock time. The reviewers are in several
 * countries, so a time such as 14:05 would leave open whose time it is.
 */
export function ago(iso: string, now: number = Date.now()): string {
  const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (m < 1) return 'たった今';
  if (m < 60) return `${m} 分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 時間前`;
  return `${Math.floor(h / 24)} 日前`;
}
