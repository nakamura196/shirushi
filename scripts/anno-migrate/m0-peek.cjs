#!/usr/bin/env node
// M0 helper (read-only): print the field shape (keys/types, strings truncated) of 1 doc per collection.
const admin = require('firebase-admin');
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const shape = (v, d = 0) => {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v.length > 40 ? `str(${v.length})` : 'str';
  if (Array.isArray(v)) return d > 4 ? `arr(${v.length})` : [`arr(${v.length})`, v.length ? shape(v[0], d + 1) : null];
  if (v && typeof v.toDate === 'function') return 'timestamp';
  if (typeof v === 'object') { if (d > 4) return 'obj'; const o = {}; for (const k of Object.keys(v)) o[k] = shape(v[k], d + 1); return o; }
  return typeof v;
};
(async () => {
  for (const c of ['annotations', 'annotationPages', 'routes', 'system', 'metadata_vocabularies', 'api_keys']) {
    const s = await db.collection(c).limit(1).get();
    s.forEach((d) => console.log(c, JSON.stringify(shape(d.data()))));
  }
})();
