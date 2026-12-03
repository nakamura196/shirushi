#!/usr/bin/env node
/**
 * M0 second pass (read-only, ~19k reads). (1) Are old `annotations` docs copies
 * of `annotationPages` items? Match by user+canvas+xywh+body text, ids differ.
 * (2) How many SvgSelectors are true polygons vs axis-aligned rectangles?
 * Same env as m0-inventory.cjs.
 */
const admin = require('firebase-admin');
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
const sel = (it, t) => [].concat(it.target?.selector || []).find((s) => s.type === t)?.value;
const shapeOf = (svg) => {
  if (!svg) return 'none';
  const nums = (svg.match(/-?\d+(\.\d+)?/g) || []).map(Number);
  const tag = /<polygon/.test(svg) ? 'polygon' : /<path/.test(svg) ? 'path' : /<rect/.test(svg) ? 'rect' : 'other';
  if (tag === 'rect') return 'rect-element';
  const pts = []; for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
  const xs = new Set(pts.map((p) => Math.round(p[0]))); const ys = new Set(pts.map((p) => Math.round(p[1])));
  const axis = xs.size <= 2 && ys.size <= 2;
  return `${tag}:${axis ? 'axis-rect' : `non-rect(${pts.length}pts)`}`;
};
const key = (u, c, it) => `${u}\n${c}\n${sel(it, 'FragmentSelector')}\n${it.body?.value}`;
(async () => {
  const pageKeys = new Set(); const pShapes = new Map(); const svgSamples = new Map();
  (await db.collection('annotationPages').get()).forEach((d) => {
    const x = d.data();
    (x.items || []).forEach((it) => {
      pageKeys.add(key(x.userId, x.canvasId, it));
      const s = shapeOf(sel(it, 'SvgSelector')); inc(pShapes, s.replace(/\(\d+pts\)/, ''));
      if (!svgSamples.has(s.split(':')[0])) svgSamples.set(s.split(':')[0], (sel(it, 'SvgSelector') || '').slice(0, 160));
    });
  });
  let same = 0; const diffUsers = new Map(); const oShapes = new Map(); let n = 0;
  (await db.collection('annotations').get()).forEach((d) => {
    const x = d.data(); n++;
    if (pageKeys.has(key(x.userId, x.canvasId, x))) same++; else inc(diffUsers, x.userId.slice(0, 6));
    inc(oShapes, shapeOf(sel(x, 'SvgSelector')).replace(/\(\d+pts\)/, ''));
  });
  console.log(`pages svg shapes: ${JSON.stringify([...pShapes])}`);
  console.log(`old svg shapes: ${JSON.stringify([...oShapes])}`);
  console.log(`svg sample (truncated): ${JSON.stringify([...svgSamples])}`);
  console.log(`old annotations ${n}: identical content in pages ${same}, not found ${n - same} by user(prefix) ${JSON.stringify([...diffUsers])}`);
})().catch((e) => { console.error(e.stack); process.exit(1); });
