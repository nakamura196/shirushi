#!/usr/bin/env node
/**
 * M0 step 1 (read-only): count docs per top-level collection with aggregation
 * queries (1 read per 1,000 docs), so the full inventory can be sized against
 * Firestore's 50k reads/day free tier before any doc is read.
 *
 * Run (firebase-admin is borrowed from the anno checkout):
 *   NODE_PATH=~/git/nakamura196/iiif-annotator/node_modules FIREBASE_SERVICE_ACCOUNT_BASE64="$(op read 'op://Personal/mirador-1809b firebase service account/credential')" node scripts/anno-migrate/m0-count.cjs
 */
const admin = require('firebase-admin');
const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
(async () => {
  const cols = await db.listCollections();
  for (const c of cols) {
    const n = (await c.count().get()).data().count;
    console.log(`${c.id}\t${n}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
