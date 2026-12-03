/**
 * 校異の確認の進み具合を、画面に出す形にまとめる純関数 (docs/notes/koui-review.md)。
 * 入力は storage の KouiProgress。日付は 'YYYY-MM-DD' (日本時間)。
 */
import type { KouiDayCount, KouiProgress } from '@/storage/types';

export interface Tally {
  checked: number;
  changed: number;
}
export interface Bucket extends Tally {
  key: string;
  label: string;
}
export interface RankRow extends Tally {
  userId: string;
  name: string;
  picture: string | null;
}

const add = (a: Tally, d: Tally) => ({ checked: a.checked + d.checked, changed: a.changed + d.changed });
const zero = (): Tally => ({ checked: 0, changed: 0 });

/** 'YYYY-MM-DD' の日付を n 日ずらす。 */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** その日を含む週の月曜。 */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return shiftDay(day, -((dow + 6) % 7));
}

export function sum(rows: KouiDayCount[], pick: (r: KouiDayCount) => boolean = () => true): Tally {
  return rows.filter(pick).reduce(add, zero());
}

/** 直近 n 週 (古い順)。 */
export function weekly(rows: KouiDayCount[], today: string, n: number): Bucket[] {
  const w0 = weekStart(today);
  const out: Bucket[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const from = shiftDay(w0, -7 * i);
    const to = shiftDay(from, 7);
    const t = sum(rows, (r) => r.day >= from && r.day < to);
    out.push({ key: from, label: `${Number(from.slice(5, 7))}/${Number(from.slice(8))}`, ...t });
  }
  return out;
}

/** 直近 n か月 (古い順)。 */
export function monthly(rows: KouiDayCount[], today: string, n: number): Bucket[] {
  const [y, m] = today.split('-').map(Number);
  const out: Bucket[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const t = sum(rows, (r) => r.day.startsWith(key));
    out.push({ key, label: `${d.getUTCMonth() + 1}月`, ...t });
  }
  return out;
}

/** 期間 [from, ∞) の人ごとの件数。確かめた数の多い順、同じなら直した数の多い順。 */
export function ranking(p: KouiProgress, from: string): RankRow[] {
  const by = new Map<string, Tally>();
  for (const r of p.daily) {
    if (!r.userId || r.day < from) continue;
    by.set(r.userId, add(by.get(r.userId) ?? zero(), r));
  }
  const who = new Map(p.workers.map((w) => [w.userId, w]));
  return [...by.entries()]
    .map(([userId, t]) => ({ userId, name: who.get(userId)?.name || '（名前なし）', picture: who.get(userId)?.picture ?? null, ...t }))
    .sort((a, b) => b.checked - a.checked || b.changed - a.changed);
}

/** 今日まで続けて作業した日数 (今日がまだなら昨日から数える)。 */
export function streak(rows: KouiDayCount[], userId: string, today: string): number {
  const days = new Set(rows.filter((r) => r.userId === userId && r.checked > 0).map((r) => r.day));
  let d = days.has(today) ? today : shiftDay(today, -1);
  let n = 0;
  while (days.has(d)) {
    n++;
    d = shiftDay(d, -1);
  }
  return n;
}

/**
 * 直しの表 (koui-apparatus の data/transcription_fixes.tsv) と同じ列の TSV。
 * 頁・群・行・直す前・直した後・注。直す前 = 投入したときの読み (auto_text)、直した後が空 = その行を消す。
 * 表の持ち主は koui-apparatus 側なので、ここはそのまま貼り足せる行を作るだけ (書式を変えるときは両方で合意する)。
 */
export function fixesTsv(
  rows: { page: string; group: string; line: string; before: string; after: string; updatedAt: string }[],
): string {
  const cell = (s: string) => s.replace(/[\t\r\n]+/g, ' ');
  const head = [
    '# Shirushi の校異の確認で、読みを変えた行（紙面と照合済み）。data/transcription_fixes.tsv に貼り足す。',
    '# page\tgroup\tline\tbefore\tafter\tnote',
  ];
  const body = rows.map((r) =>
    [r.page, r.group, r.line, r.before, r.after, `Shirushi で紙面と照合 ${r.updatedAt.slice(0, 10)}`].map(cell).join('\t'),
  );
  return [...head, ...body].join('\n') + '\n';
}
