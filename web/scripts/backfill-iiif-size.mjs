/**
 * 既存のコマに、IIIF 配信の原寸 (canvases.iiif_width / iiif_height) を埋める。
 *
 * migration 0029 で足した列。取り込み画面は 0029 以降、info.json から自動で入れるが、
 * それより前のコマは空のまま。空だと書き出しの切り出し URL・iiifXywh が倍率 1 で出る
 * (史料編纂所のように `full/full` を縮めて返す配信では、約 1.47 倍ずれる)。
 *
 *   node scripts/backfill-iiif-size.mjs           … 試し運転。問い合わせて件数を出すだけで、書き込まない
 *   node scripts/backfill-iiif-size.mjs --apply   … 書き込む
 *
 * 要る環境変数: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN (本番は scripts/turso-prod.zsh から)
 *
 * - 対象は、画像の URL が IIIF の `…/full/(full|max)/0/default.(jpg|png|webp)` の形で、iiif_width が空のコマ
 * - info.json は配信の画像ごとに 1 回。同時に 4 本まで、各問い合わせの後に 100 ms 待つ
 * - 取れたものだけ書く。取れなかったものは空のまま (倍率 1 = これまでどおり)
 * - 書くのは iiif_width / iiif_height と updated_at だけ。updated_at を進めるのは、
 *   原寸が取り込んだ大きさと違う (= 書き出しの値が変わる) コマだけ。「前回から変わったコマ」を取りに来る
 *   外部のシステムに、直った切り出し URL を取り直してもらうため。値が変わらないコマ (2026-11-14 の本番では
 *   3,139 件中 3,101 件) は「更新された」ように見せない。
 *   revision は進めない (編集中の人の保存が衝突扱いにならないように)
 */
import { createClient } from '@libsql/client/web';

const APPLY = process.argv.includes('--apply');
const CONCURRENCY = 4;
const PAUSE_MS = 100;
const IIIF_FULL_RE = /^(.*)\/full\/(?:max|full)\/0\/default\.(jpg|png|webp)$/;

const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error('TURSO_DATABASE_URL が設定されていません。');
  process.exit(1);
}
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

const rows = (
  await db.execute('SELECT id, image_url, width, height FROM canvases WHERE iiif_width IS NULL ORDER BY id')
).rows.map((r) => ({ id: String(r.id), imageUrl: String(r.image_url), width: Number(r.width), height: Number(r.height) }));

const byBase = new Map();
let notIiif = 0;
for (const r of rows) {
  const m = IIIF_FULL_RE.exec(r.imageUrl);
  if (!m) {
    notIiif++;
    continue;
  }
  if (!byBase.has(m[1])) byBase.set(m[1], []);
  byBase.get(m[1]).push(r);
}
console.log(`空のコマ ${rows.length} 件（IIIF の形 ${rows.length - notIiif} 件・配信の画像 ${byBase.size} 枚、IIIF でない ${notIiif} 件）`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function info(base) {
  try {
    const res = await fetch(`${base}/info.json`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const j = await res.json();
    const w = Number(j?.width);
    const h = Number(j?.height);
    return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? { w: Math.round(w), h: Math.round(h) } : null;
  } catch {
    return null;
  }
}

const bases = [...byBase.keys()];
const found = new Map();
let next = 0;
let doneN = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < bases.length) {
      const b = bases[next++];
      const s = await info(b);
      if (s) found.set(b, s);
      doneN++;
      if (doneN % 100 === 0) console.log(`  info.json ${doneN} / ${bases.length}`);
      await sleep(PAUSE_MS);
    }
  }),
);

const updates = [];
let scaled = 0;
const ratios = new Map();
for (const [base, list] of byBase) {
  const s = found.get(base);
  if (!s) continue;
  for (const r of list) {
    const changes = s.w !== r.width || s.h !== r.height;
    updates.push({ id: r.id, w: s.w, h: s.h, changes });
    if (changes) {
      scaled++;
      const k = (s.w / r.width).toFixed(3);
      ratios.set(k, (ratios.get(k) ?? 0) + 1);
    }
  }
}
const failedBases = bases.length - found.size;
console.log(`取れた: コマ ${updates.length} 件（配信の画像 ${found.size} 枚）、取れなかった配信の画像 ${failedBases} 枚`);
console.log(`うち取り込んだ大きさと原寸が違う（書き出しの値が変わる）: ${scaled} 件`);
for (const [k, n] of [...ratios].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  倍率 ${k}: ${n} 件`);

if (!APPLY) {
  console.log('\n試し運転なので書き込んでいません。書き込むには --apply を付けて流してください。');
  db.close();
  process.exit(0);
}

const t = new Date().toISOString();
const CHUNK = 200;
for (let i = 0; i < updates.length; i += CHUNK) {
  await db.batch(
    updates.slice(i, i + CHUNK).map((u) =>
      // iiif_width IS NULL を条件に残す: 流している間に取り込み直されたコマを上書きしない
      u.changes
        ? {
            sql: 'UPDATE canvases SET iiif_width = ?, iiif_height = ?, updated_at = ? WHERE id = ? AND iiif_width IS NULL',
            args: [u.w, u.h, t, u.id],
          }
        : { sql: 'UPDATE canvases SET iiif_width = ?, iiif_height = ? WHERE id = ? AND iiif_width IS NULL', args: [u.w, u.h, u.id] },
    ),
    'write',
  );
  console.log(`  書き込み ${Math.min(i + CHUNK, updates.length)} / ${updates.length}`);
}
console.log(`${updates.length} 件を書き込みました（うち更新時刻を進めたもの ${updates.filter((u) => u.changes).length} 件）。`);
db.close();
