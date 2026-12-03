#!/usr/bin/env node
/**
 * M0 (read-only, annotationPages only ≈ 4.7k reads): classify SvgSelector paths
 * as axis-aligned rectangles vs rotated/free polygons, from the d="…" data only.
 */
const admin = require('firebase-admin');
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
(async () => {
  const shapes = new Map(); const users = new Map(); const curves = new Map();
  (await admin.firestore().collection('annotationPages').get()).forEach((doc) => {
    const x = doc.data();
    for (const it of x.items || []) {
      const svg = [].concat(it.target?.selector || []).find((s) => s.type === 'SvgSelector')?.value;
      if (!svg) { inc(shapes, 'no svg (rect from xywh)'); continue; }
      const ds = [...svg.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1]);
      if (ds.length !== 1) { inc(shapes, `paths=${ds.length}`); continue; }
      if (/[CcQqAaSsTt]/.test(ds[0])) inc(curves, 'curve');
      const nums = (ds[0].match(/-?\d+(\.\d+)?/g) || []).map(Number);
      const pts = []; for (let i = 0; i + 1 < nums.length; i += 2) pts.push(nums.slice(i, i + 2));
      const xs = new Set(pts.map((p) => p[0].toFixed(1))); const ys = new Set(pts.map((p) => p[1].toFixed(1)));
      const k = xs.size <= 2 && ys.size <= 2 ? 'axis rect' : `polygon ${pts.length} pts`;
      inc(shapes, k); if (!k.startsWith('axis')) inc(users, x.userId.slice(0, 6));
    }
  });
  console.log(JSON.stringify([...shapes].sort((a, b) => b[1] - a[1])));
  console.log('curves', JSON.stringify([...curves]), 'polygon users', JSON.stringify([...users]));
})().catch((e) => { console.error(e.stack); process.exit(1); });
