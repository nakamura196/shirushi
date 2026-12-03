/**
 * anno → Studio migration CLI. Run through `node scripts/anno-import.mjs <command> …` (bundles this
 * file with esbuild so the `@/` imports resolve). Runbook: docs/design/anno-merge-runbook.md.
 *
 * Commands:
 *   fixture  --out DIR                     write the synthetic dump (tests / rehearsal)
 *   prefetch (--dump DIR | --list FILE) --cache DIR [--probe interest|first|none] [--refresh] [--fixture]
 *   plan     --dump DIR --cache DIR --target T --out PLAN.json [--batch ID] [--since ISO]
 *            [--old-only include|skip] [--include-no-auth] [--exclude-uids a,b]
 *   apply    --plan PLAN.json --target T [--dry-run]       (ledger: PLAN.json → PLAN.ledger.jsonl)
 *   verify   --plan PLAN.json --dump DIR --cache DIR --target T [--samples N]
 *   rollback --batch ID --target T [--ledger FILE] [--dry-run]
 *
 * Targets: `local` = the local D1 of web/wrangler.jsonc (wrangler --local state), `turso` =
 * TURSO_DATABASE_URL / TURSO_AUTH_TOKEN from the environment (inject with `op run`, never on disk);
 * writes to Turso need `--confirm-db <database name>` matching the URL.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { D1Database } from '@cloudflare/workers-types';

import { applyPlan, readStudioState, rollbackBatch, verify, type LedgerEntry } from './apply';
import { parseJsonl, type Dump } from './dump';
import { FIX_BASE, fixtureFiles, makeFixture } from './fixture';
import { fixtureFetch, interestFromDump, prefetch, readFactsCache, urlsFromList } from './prefetch';
import { buildPlan, candidateManifests, type Plan } from './transform';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (k: string): string | undefined => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (k: string) => argv.includes(`--${k}`);
const need = (k: string): string => {
  const v = opt(k);
  if (!v) throw new Error(`--${k} is required`);
  return v;
};
const log = (s: string) => console.log(s);

function readDump(dir: string): Dump {
  const read = <T>(f: string, required: boolean): T[] => {
    const p = join(dir, f);
    if (!existsSync(p)) {
      if (required) throw new Error(`${p} is missing`);
      return [];
    }
    return parseJsonl<T>(readFileSync(p, 'utf8'));
  };
  return {
    annotationPages: read('annotationPages.jsonl', true),
    annotations: read('annotations.jsonl', false),
    apiKeys: read('api_keys.jsonl', false),
    vocabularies: read('metadata_vocabularies.jsonl', false),
    authUsers: read('auth-users.jsonl', true),
  };
}

let dispose: (() => Promise<void>) | null = null;

async function target(write: boolean): Promise<{ db: D1Database; name: string }> {
  const t = need('target');
  if (t === 'local') {
    const { getPlatformProxy } = await import('wrangler');
    const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.jsonc', persist: true });
    dispose = () => proxy.dispose();
    if (!proxy.env.DB) throw new Error('no DB binding in wrangler.jsonc');
    return { db: proxy.env.DB, name: 'local D1 (shiryo-studio, --local)' };
  }
  if (t === 'turso') {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url) throw new Error('TURSO_DATABASE_URL is not set (use op run)');
    const host = new URL(url.replace(/^libsql:/, 'https:')).host;
    const dbName = host.split('.')[0].replace(/-[^-]+$/, ''); // <db>-<org>.turso.io
    if (write && opt('confirm-db') !== dbName) throw new Error(`writing to Turso "${dbName}": pass --confirm-db ${dbName}`);
    const { createClient } = await import('@libsql/client/web');
    const { createTursoD1 } = await import('@/storage/turso/d1-compat');
    const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    dispose = async () => client.close();
    return { db: createTursoD1(client), name: `Turso ${dbName}` };
  }
  throw new Error('--target local|turso');
}

const readPlan = (f: string): Plan => JSON.parse(readFileSync(f, 'utf8')) as Plan;
const ledgerPath = (planFile: string) => planFile.replace(/\.json$/, '') + '.ledger.jsonl';

async function main() {
  switch (cmd) {
    case 'fixture': {
      const out = need('out');
      mkdirSync(out, { recursive: true });
      for (const [f, body] of Object.entries(fixtureFiles(makeFixture()))) writeFileSync(join(out, f), body);
      log(`wrote synthetic dump to ${out}`);
      return;
    }
    case 'prefetch': {
      const cache = need('cache');
      let urls: string[];
      let interest: Map<string, Set<string>> | undefined;
      if (opt('dump')) {
        const d = readDump(need('dump'));
        interest = interestFromDump(d.annotationPages, d.annotations);
        urls = [...interest.keys()];
      } else {
        urls = urlsFromList(readFileSync(need('list'), 'utf8'));
      }
      const probe = opt('probe') as 'interest' | 'first' | 'none' | undefined;
      const facts = await prefetch(urls, {
        cacheDir: cache,
        canvasesOfInterest: interest,
        probe,
        refresh: flag('refresh'),
        pauseMs: Number(opt('pause-ms') ?? 200),
        concurrency: Number(opt('concurrency') ?? 2),
        fetch: flag('fixture') ? fixtureFetch(makeFixture().site, FIX_BASE) : undefined,
        log,
      });
      const ok = [...facts.values()].filter((f) => f.ok);
      const sizes: Record<string, number> = {};
      for (const f of ok) for (const c of f.canvases) if (c.sizeFrom) sizes[c.sizeFrom] = (sizes[c.sizeFrom] ?? 0) + 1;
      log(`manifests: ${facts.size} (ok ${ok.length}, failed ${facts.size - ok.length}); sized canvases by ${JSON.stringify(sizes)}`);
      for (const f of facts.values()) if (!f.ok) log(`  failed: ${f.url} — ${f.error}`);
      return;
    }
    case 'plan': {
      const dump = readDump(need('dump'));
      const manifests = readFactsCache(need('cache'));
      const { db, name } = await target(false);
      const state = await readStudioState(db, candidateManifests(dump), dump.apiKeys.map((k) => k.data.keyHash));
      const now = new Date().toISOString();
      const since = opt('since');
      const batch = opt('batch') ?? `anno-${since ? 'delta' : 'full'}-${now.replace(/[-:]/g, '').slice(0, 13)}`;
      const plan = buildPlan({
        dump,
        batch,
        now,
        manifests,
        ...state,
        options: {
          since,
          oldOnly: (opt('old-only') as 'include' | 'skip') ?? 'include',
          includeNoAuth: flag('include-no-auth'),
          excludeUids: opt('exclude-uids')?.split(',').filter(Boolean),
        },
      });
      const out = need('out');
      writeFileSync(out, JSON.stringify(plan) + '\n', { mode: 0o600 });
      writeFileSync(out.replace(/\.json$/, '') + '.report.json', JSON.stringify(plan.report, null, 2) + '\n', { mode: 0o600 });
      const r = plan.report;
      log(`plan ${batch} against ${name}${since ? ` (delta since ${since})` : ''} → ${out}`);
      log(`  rows: users ${plan.users.length}, projects ${plan.projects.length}, members ${plan.members.length}, sources ${plan.sources.length}, canvases ${plan.canvases.length}, notes ${plan.notes.length}, api_keys ${plan.apiKeys.length}`);
      log(`  users: ${r.users.length} (create ${r.users.filter((u) => u.action === 'create').length}, reuse ${r.users.filter((u) => u.action !== 'create').length}), skipped ${r.skippedUsers.length} ${JSON.stringify(r.skippedUsers.map((s) => s.reason))}`);
      log(`  geometry ${JSON.stringify(r.geometry)}  body ${JSON.stringify(r.bodyFormat)}`);
      log(`  old annotations ${JSON.stringify(r.old)}`);
      log(`  canvas sizes from ${JSON.stringify(r.sizeFrom)}; dead manifests ${r.deadManifests.length}; canvases not in manifest ${r.canvasesNotInManifest.length}`);
      log(`  api keys ${JSON.stringify(r.apiKeys)}  vocab ${JSON.stringify(r.vocab)}`);
      return;
    }
    case 'apply': {
      const planFile = need('plan');
      const plan = readPlan(planFile);
      const dry = flag('dry-run');
      const { db, name } = await target(!dry);
      const lp = ledgerPath(planFile);
      const res = await applyPlan(db, plan, {
        dryRun: dry,
        log,
        onLedger: (e: LedgerEntry[]) => appendFileSync(lp, e.map((x) => JSON.stringify(x)).join('\n') + '\n', { mode: 0o600 }),
      });
      log(`${dry ? 'DRY RUN ' : ''}apply ${plan.batch} → ${name}`);
      for (const [t, x] of Object.entries(res.tables)) log(`  ${t.padEnd(16)} planned ${x.planned}, existing ${x.existing}, insert ${x.insert}, update ${x.update}, delete ${x.delete}, conflicts ${x.conflicts}`);
      log(`  indexes per table ${JSON.stringify(res.indexes)}`);
      log(`  rows written: estimated ${res.estimatedRowsWritten}${res.measuredRowsWritten !== null ? `, measured ${res.measuredRowsWritten}` : ''}`);
      for (const w of res.warnings) log(`  WARNING: ${w}`);
      if (!dry) log(`  ledger: ${lp}`);
      return;
    }
    case 'verify': {
      const plan = readPlan(need('plan'));
      const dump = readDump(need('dump'));
      const { db, name } = await target(false);
      const v = await verify(db, plan, dump, readFactsCache(need('cache')), Number(opt('samples') ?? 200));
      log(`verify ${plan.batch} on ${name}: ${v.ok ? 'OK' : 'MISMATCH'}`);
      for (const u of v.perUser) if (u.expected !== u.actual) log(`  user ${u.uid.slice(0, 6)}…: expected ${u.expected}, actual ${u.actual}`);
      for (const m of v.perManifest) if (m.expected !== m.actual) log(`  manifest ${m.manifest}: expected ${m.expected}, actual ${m.actual}`);
      log(`  users ${v.perUser.length} (${v.perUser.filter((u) => u.expected === u.actual).length} match), manifests ${v.perManifest.length} (${v.perManifest.filter((m) => m.expected === m.actual).length} match)`);
      log(`  coordinate round-trip: ${v.samples} samples, max error ${v.maxErrorCanvasPx} canvas px, failures ${v.sampleFailures.length}`);
      for (const f of v.sampleFailures.slice(0, 20)) log(`    ${f.sourceRef}: ${f.reason}`);
      if (!v.ok) process.exitCode = 1;
      return;
    }
    case 'rollback': {
      const batch = need('batch');
      const lf = opt('ledger');
      const ledger = lf ? parseJsonl<LedgerEntry>(readFileSync(lf, 'utf8')) : null;
      const dry = flag('dry-run');
      const { db, name } = await target(!dry);
      if (dry) {
        const mine = ledger?.filter((e) => e.batch === batch) ?? [];
        const byTable: Record<string, number> = {};
        for (const e of mine) byTable[`${e.op} ${e.table}`] = (byTable[`${e.op} ${e.table}`] ?? 0) + 1;
        const n = await db.prepare('SELECT COUNT(*) AS n FROM notes WHERE import_batch = ?').bind(batch).first<{ n: number }>();
        log(`DRY RUN rollback ${batch} on ${name}: ledger ${JSON.stringify(byTable)}; notes with this import_batch: ${n?.n}`);
        return;
      }
      const r = await rollbackBatch(db, batch, ledger);
      log(`rollback ${batch} on ${name}: deleted ${JSON.stringify(r.deleted)}, restored ${r.restored}${ledger ? '' : ' (no ledger: projects/users/api_keys kept)'}`);
      return;
    }
    default:
      console.error('usage: node scripts/anno-import.mjs fixture|prefetch|plan|apply|verify|rollback … (see src/migrate/anno/cli.ts)');
      process.exitCode = 2;
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (dispose) await dispose();
  });
