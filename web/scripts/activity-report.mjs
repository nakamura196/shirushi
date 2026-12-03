/**
 * 本番の作業履歴を API で見る。誰が・どのプロジェクトで・何をしたかを、直近 N 日分まとめる。
 * 定期の点検用（docs/ACTIVITY_CHECK.md）。
 *
 *   SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" node scripts/activity-report.mjs [--days 7] [--limit 10]
 *
 * 使う API: GET /api/v1/projects（一覧と lastActivity）、
 * GET /api/v1/projects/{id}/activity?summary=1&since=…（利用者ごとの集計）、
 * GET /api/v1/projects/{id}/activity?limit=…（最近の履歴）。読むだけで、何も書き換えない。
 * 見えるのは、鍵の持ち主がメンバーになっているプロジェクトだけ。
 *
 * 要る環境変数: SHIRYO_API_KEY。SHIRYO_BASE_URL で行き先を変えられる（既定は本番）。
 */
const base = (process.env.SHIRYO_BASE_URL ?? 'https://shirushi.ldas.jp').replace(/\/$/, '');
const key = process.env.SHIRYO_API_KEY?.trim();
if (!key) {
  console.error('SHIRYO_API_KEY が設定されていません。');
  process.exit(1);
}

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const days = opt('--days', 7);
const limit = opt('--limit', 10);

const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
const since = new Date(sinceMs).toISOString();
const fmt = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });

async function get(path) {
  const res = await fetch(`${base}/api/v1${path}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

const listed = await get('/projects');
const projects = (Array.isArray(listed) ? listed : listed.projects)
  .filter((p) => p.lastActivity && p.lastActivity.at >= since)
  .sort((a, b) => b.lastActivity.at.localeCompare(a.lastActivity.at));

console.log(`=== Shirushi: 直近 ${days} 日（${fmt(since)} 以降）===`);
if (projects.length === 0) {
  console.log('この期間の作業はありません。');
  process.exit(0);
}

for (const p of projects) {
  const id = encodeURIComponent(p.id);
  const { contributions } = await get(`/projects/${id}/activity?summary=1&since=${encodeURIComponent(since)}`);
  const { entries } = await get(`/projects/${id}/activity?limit=${limit}`);

  console.log(`\n■ ${p.title}`);
  console.log(`  最終: ${fmt(p.lastActivity.at)}  ${p.lastActivity.userName}  ${p.lastActivity.kind}`);
  for (const c of contributions) {
    const kinds = Object.entries(c.counts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
    console.log(`  - ${c.userName}: 編集 ${c.edits} / 点検 ${c.reviews}（最終 ${fmt(c.lastAt)}）  ${kinds}`);
  }
  console.log(`  最近の ${entries.length} 件:`);
  for (const e of entries) {
    console.log(`    ${fmt(e.at)}  ${e.userName}  ${e.kind}  ${e.canvasLabel ?? ''}`);
  }
}
