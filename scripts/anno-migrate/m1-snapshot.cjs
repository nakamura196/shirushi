#!/usr/bin/env node
/**
 * M1 snapshot (read-only). Dumps Firestore collections of the anno project to
 * JSONL (one doc per line, Firestore types kept as tagged values) plus the
 * Firebase Auth user list, so M2 can work from files without re-reading Firestore.
 *
 * Reads: 1 per doc, plus 1 per 1,000 docs for the count check. Firestore's free
 * tier is 50k reads/day (resets 00:00 US Pacific) and anno itself reads from the
 * same quota, so the script refuses to start if the planned reads exceed
 * MAX_READS (default 25,000). Split big runs with --collections.
 *
 * Output (outside git; contains user data):
 *   $OUT_DIR/<collection>.jsonl   {"id","path","createTime","updateTime","data"}
 *   $OUT_DIR/auth-users.jsonl     {"uid","email","providers","created","lastSignIn","disabled"}
 *   $OUT_DIR/manifest.json        counts, sha256, start/end time (merged across runs)
 *
 * Run from the repo root:
 *   NODE_PATH=~/git/nakamura196/iiif-annotator/node_modules FIREBASE_SERVICE_ACCOUNT_BASE64="$(op read 'op://Personal/mirador-1809b firebase service account/credential')" OUT_DIR=~/git/shiryo/shiryo-studio-backups/anno-m1/2026-11-16 node scripts/anno-migrate/m1-snapshot.cjs --collections annotationPages,api_keys,metadata_vocabularies,system --auth
 *
 * Flags: --collections a,b   (default: annotationPages,annotations,api_keys,metadata_vocabularies,system;
 *                             `routes` belongs to another app and is never dumped)
 *        --auth              also dump Firebase Auth users (does not use Firestore quota)
 *        --dry-run           only count (aggregation reads) and print the plan
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('firebase-admin');

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const DEFAULT = ['annotationPages', 'annotations', 'api_keys', 'metadata_vocabularies', 'system'];
const collections = (opt('--collections') || DEFAULT.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
if (collections.includes('routes')) { console.error('routes is not anno data; refusing'); process.exit(2); }
const MAX_READS = Number(process.env.MAX_READS || 25000);
const OUT_DIR = process.env.OUT_DIR;
if (!OUT_DIR && !flag('--dry-run')) { console.error('OUT_DIR is required'); process.exit(2); }

const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf-8'));
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const { Timestamp, GeoPoint, DocumentReference } = admin.firestore;

// Keep Firestore types recoverable: {"__type":"timestamp","value":ISO,"seconds","nanos"} etc.
function enc(v) {
  if (v === null || v === undefined) return v ?? null;
  if (v instanceof Timestamp) return { __type: 'timestamp', value: v.toDate().toISOString(), seconds: v.seconds, nanos: v.nanoseconds };
  if (v instanceof GeoPoint) return { __type: 'geopoint', latitude: v.latitude, longitude: v.longitude };
  if (v instanceof DocumentReference) return { __type: 'ref', path: v.path };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { __type: 'bytes', base64: Buffer.from(v).toString('base64') };
  if (Array.isArray(v)) return v.map(enc);
  if (typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = enc(x); return o; }
  return v;
}
const iso = (t) => (t ? t.toDate().toISOString() : null);
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

(async () => {
  const startedAt = new Date().toISOString();
  const counts = {};
  for (const c of collections) counts[c] = (await db.collection(c).count().get()).data().count;
  const planned = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`plan: ${JSON.stringify(counts)}  doc reads ≈ ${planned} (limit ${MAX_READS})`);
  if (flag('--dry-run')) return;
  if (planned > MAX_READS) { console.error('over MAX_READS; split with --collections'); process.exit(3); }

  fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });
  const mfPath = path.join(OUT_DIR, 'manifest.json');
  const mf = fs.existsSync(mfPath) ? JSON.parse(fs.readFileSync(mfPath, 'utf-8')) : { project: sa.project_id, files: {} };

  for (const c of collections) {
    // Paginate by document id so a failure mid-way does not re-read from the start in one giant get().
    const file = path.join(OUT_DIR, `${c}.jsonl`);
    const out = fs.openSync(file, 'w', 0o600);
    let n = 0; let last = null; const PAGE = 500;
    for (;;) {
      let q = db.collection(c).orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE);
      if (last) q = q.startAfter(last);
      const snap = await q.get();
      for (const d of snap.docs) {
        fs.writeSync(out, JSON.stringify({ id: d.id, path: d.ref.path, createTime: iso(d.createTime), updateTime: iso(d.updateTime), data: enc(d.data()) }) + '\n');
        n++;
      }
      if (snap.size < PAGE) break;
      last = snap.docs[snap.docs.length - 1];
    }
    fs.closeSync(out);
    const ok = n === counts[c];
    console.log(`${c}: ${n} docs ${ok ? 'OK' : `MISMATCH (count said ${counts[c]})`}`);
    mf.files[`${c}.jsonl`] = { collection: c, docs: n, countQuery: counts[c], sha256: sha256(file), dumpedAt: new Date().toISOString() };
  }

  if (flag('--auth')) {
    const file = path.join(OUT_DIR, 'auth-users.jsonl');
    const out = fs.openSync(file, 'w', 0o600);
    let n = 0; let token;
    do {
      const r = await admin.auth().listUsers(1000, token);
      for (const u of r.users) {
        fs.writeSync(out, JSON.stringify({ uid: u.uid, email: u.email ?? null, emailVerified: u.emailVerified, providers: u.providerData.map((p) => p.providerId), created: u.metadata.creationTime, lastSignIn: u.metadata.lastSignInTime, disabled: u.disabled }) + '\n');
        n++;
      }
      token = r.pageToken;
    } while (token);
    fs.closeSync(out);
    console.log(`auth users: ${n}`);
    mf.files['auth-users.jsonl'] = { docs: n, sha256: sha256(file), dumpedAt: new Date().toISOString() };
  }

  (mf.runs ||= []).push({ startedAt, finishedAt: new Date().toISOString(), collections, auth: flag('--auth') });
  fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2) + '\n', { mode: 0o600 });
  console.log(`wrote ${OUT_DIR}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
