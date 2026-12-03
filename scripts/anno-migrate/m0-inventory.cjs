#!/usr/bin/env node
/**
 * M0 inventory (read-only). Reads every doc of the anno collections once
 * (~19k reads; free tier is 50k/day) plus Firebase Auth users, and prints
 * aggregate counts only. Per-user rows (with emails) go to OUT_DIR, outside git.
 *
 * Run from the repo root:
 *   NODE_PATH=~/git/nakamura196/iiif-annotator/node_modules FIREBASE_SERVICE_ACCOUNT_BASE64="$(op read 'op://Personal/mirador-1809b firebase service account/credential')" OUT_DIR=~/git/shiryo/shiryo-studio-backups/anno-m0 node scripts/anno-migrate/m0-inventory.cjs
 */
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const OUT_DIR = process.env.OUT_DIR;

const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const top = (m, n = 10) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const ts = (t) => (t && t.toDate ? t.toDate().toISOString().slice(0, 10) : null);
const host = (u) => { try { return new URL(u).host; } catch { return '(bad url)'; } };
const isHtml = (s) => typeof s === 'string' && /<\/?[a-z][^>]*>/i.test(s);

function itemStats(it, acc) {
  const sels = [].concat(it.target?.selector || []);
  const types = sels.map((s) => s.type).sort().join('+') || (typeof it.target === 'string' ? 'targetString' : 'none');
  inc(acc.selectors, types);
  const frag = sels.find((s) => s.type === 'FragmentSelector');
  if (frag) inc(acc.xywhForm, /xywh=pixel:/.test(frag.value) ? 'xywh=pixel:' : /xywh=percent:/.test(frag.value) ? 'xywh=percent:' : 'xywh=');
  const bodies = [].concat(it.body || []);
  inc(acc.bodyCount, String(bodies.length));
  for (const b of bodies) {
    inc(acc.bodyType, `${b.type || '?'}${b.purpose ? '/' + b.purpose : ''}`);
    if (isHtml(b.value)) acc.html++;
  }
  if (Array.isArray(it.tags) && it.tags.length) { acc.withTags++; it.tags.forEach((t) => inc(acc.tags, t)); }
  if (Array.isArray(it.metadata) && it.metadata.length) { acc.withMeta++; it.metadata.forEach((m) => inc(acc.metaLabels, m.label ?? '(no label)')); }
  for (const k of Object.keys(it)) inc(acc.itemKeys, k);
}
const newAcc = () => ({ selectors: new Map(), xywhForm: new Map(), bodyCount: new Map(), bodyType: new Map(), tags: new Map(), metaLabels: new Map(), itemKeys: new Map(), html: 0, withTags: 0, withMeta: 0 });
const dump = (name, acc) => {
  console.log(`  selectors: ${JSON.stringify(top(acc.selectors))}`);
  console.log(`  xywh form: ${JSON.stringify(top(acc.xywhForm))}`);
  console.log(`  bodies/item: ${JSON.stringify(top(acc.bodyCount))}  body types: ${JSON.stringify(top(acc.bodyType))}`);
  console.log(`  HTML bodies: ${acc.html}  items with tags: ${acc.withTags} ${JSON.stringify(top(acc.tags))}`);
  console.log(`  items with metadata: ${acc.withMeta}  top labels: ${JSON.stringify(top(acc.metaLabels, 15))}`);
  console.log(`  item keys: ${JSON.stringify(top(acc.itemKeys, 20))}`);
};

(async () => {
  const users = new Map(); // uid -> {pagesItems, oldItems, manifests:Set, pagesLast, oldLast}
  const u = (id) => { if (!users.has(id)) users.set(id, { pagesItems: 0, oldItems: 0, manifests: new Set(), pagesLast: '', oldLast: '' }); return users.get(id); };

  // annotationPages
  const pages = await db.collection('annotationPages').get();
  const pAcc = newAcc(); const pManif = new Set(); const pCanvas = new Set(); const pHosts = new Map();
  const shardMax = new Map(); const itemIds = new Map(); let pItems = 0; let emptyDocs = 0; let pMin = '9999', pMax = '';
  const itemsPerCanvas = new Map();
  pages.forEach((d) => {
    const x = d.data(); const items = x.items || [];
    if (!items.length) emptyDocs++;
    pItems += items.length; pManif.add(x.manifestId); pHosts.has(host(x.manifestId)) || pHosts.set(host(x.manifestId), 0); inc(pHosts, host(x.manifestId), 0);
    const ck = `${x.userId}\n${x.manifestId}\n${x.canvasId}`; pCanvas.add(ck); inc(itemsPerCanvas, ck, items.length);
    shardMax.set(x.base, Math.max(shardMax.get(x.base) ?? -1, x.shard ?? 0));
    const r = u(x.userId); r.pagesItems += items.length; r.manifests.add(x.manifestId);
    const m = ts(x.modified) || ''; if (m > r.pagesLast) r.pagesLast = m; if (m && m < pMin) pMin = m; if (m > pMax) pMax = m;
    items.forEach((it) => { itemStats(it, pAcc); inc(itemIds, it.id); });
  });
  for (const [k] of pCanvas.entries ? [] : []) void k;
  pManif.forEach((mf) => inc(pHosts, host(mf)));
  const dupIds = [...itemIds.values()].filter((n) => n > 1).length;
  const multiShard = [...shardMax.values()].filter((n) => n > 0).length;
  const maxPerCanvas = Math.max(...itemsPerCanvas.values());
  console.log(`annotationPages: docs ${pages.size} (empty ${emptyDocs}), items ${pItems}, canvases(user×manifest×canvas) ${pCanvas.size}, canvases using >1 shard ${multiShard}, max items/canvas ${maxPerCanvas}`);
  console.log(`  distinct manifests ${pManif.size}, duplicate item ids ${dupIds}, modified ${pMin}..${pMax}`);
  console.log(`  manifest hosts: ${JSON.stringify(top(pHosts, 12))}`);
  dump('pages', pAcc);

  // old annotations
  const old = await db.collection('annotations').get();
  const oAcc = newAcc(); const oManif = new Set(); let inPages = 0; let oMin = '9999', oMax = '';
  const oCanvas = new Set(); let canvasAlsoInPages = 0; const oByYear = new Map();
  old.forEach((d) => {
    const x = d.data();
    itemStats(x, oAcc); oManif.add(x.manifestId);
    if (itemIds.has(x.id)) inPages++;
    const ck = `${x.userId}\n${x.manifestId}\n${x.canvasId}`; if (!oCanvas.has(ck)) { oCanvas.add(ck); if (pCanvas.has(ck)) canvasAlsoInPages++; }
    const r = u(x.userId); r.oldItems++; r.manifests.add(x.manifestId);
    const m = ts(x.modified) || ''; if (m > r.oldLast) r.oldLast = m; if (m && m < oMin) oMin = m; if (m > oMax) oMax = m;
    inc(oByYear, m.slice(0, 4));
  });
  const manifOnlyOld = [...oManif].filter((m) => !pManif.has(m)).length;
  console.log(`annotations (old): docs ${old.size}, ids also in annotationPages ${inPages}, canvases ${oCanvas.size} (also in pages ${canvasAlsoInPages}), manifests ${oManif.size} (only in old ${manifOnlyOld}), modified ${oMin}..${oMax}`);
  console.log(`  by year: ${JSON.stringify([...oByYear.entries()].sort())}`);
  dump('old', oAcc);

  // small collections
  const keys = await db.collection('api_keys').get();
  const keyUsers = new Map(); keys.forEach((d) => inc(keyUsers, d.data().userId));
  const vocabs = await db.collection('metadata_vocabularies').get();
  const vocabSizes = []; vocabs.forEach((d) => { const v = d.data().vocabularies || []; vocabSizes.push(`${v.length} vocab / ${v.reduce((a, b) => a + (b.properties?.length || 0), 0)} props`); });
  const routes = await db.collection('routes').get(); const routeUsers = new Set(); routes.forEach((d) => routeUsers.add(d.data().userId));
  const sys = await db.collection('system').get(); const sysDocs = []; sys.forEach((d) => sysDocs.push(`${d.id}=${JSON.stringify({ enabled: d.data().enabled })}`));
  console.log(`api_keys: ${keys.size} (users ${keyUsers.size})  metadata_vocabularies: ${vocabs.size} [${vocabSizes.join('; ')}]  routes: ${routes.size} (users ${routeUsers.size})  system: ${sysDocs.join(' ')}`);

  // auth users
  const auth = []; let tok;
  do { const r = await admin.auth().listUsers(1000, tok); auth.push(...r.users); tok = r.pageToken; } while (tok);
  const providers = new Map(); auth.forEach((a) => a.providerData.forEach((p) => inc(providers, p.providerId)));
  const authIds = new Set(auth.map((a) => a.uid));
  const dataUsers = [...users.keys()];
  const noAuth = dataUsers.filter((id) => !authIds.has(id)).length;
  const noEmail = auth.filter((a) => !a.email).length;
  const active2026 = [...users.values()].filter((r) => (r.pagesLast || r.oldLast) >= '2026-01-01').length;
  console.log(`auth users: ${auth.size ?? auth.length} (no email ${noEmail}) providers ${JSON.stringify(top(providers))}`);
  console.log(`users with data: ${dataUsers.length} (pages ${[...users.values()].filter((r) => r.pagesItems).length}, old only ${[...users.values()].filter((r) => !r.pagesItems && r.oldItems).length}), without auth record ${noAuth}, active since 2026-01-01 ${active2026}`);
  const dist = [...users.values()].map((r) => r.pagesItems + r.oldItems).sort((a, b) => b - a);
  console.log(`  items per user (desc, pages+old): ${JSON.stringify(dist)}`);

  if (OUT_DIR) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const byUid = new Map(auth.map((a) => [a.uid, a]));
    const rows = [['uid', 'email', 'pages_items', 'old_items', 'manifests', 'pages_last', 'old_last', 'api_keys', 'last_sign_in'].join('\t')];
    for (const [id, r] of [...users.entries()].sort((a, b) => (b[1].pagesItems + b[1].oldItems) - (a[1].pagesItems + a[1].oldItems))) {
      const a = byUid.get(id);
      rows.push([id, a?.email || '', r.pagesItems, r.oldItems, r.manifests.size, r.pagesLast, r.oldLast, keyUsers.get(id) || 0, a?.metadata.lastSignInTime || ''].join('\t'));
    }
    const f = path.join(OUT_DIR, `users-${new Date().toISOString().slice(0, 10)}.tsv`);
    fs.writeFileSync(f, rows.join('\n') + '\n');
    console.log(`per-user rows: ${f}`);
  }
})().catch((e) => { console.error(e.stack); process.exit(1); });
