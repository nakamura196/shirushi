/**
 * The SPA must not ship server code. The page bodies (`body.tsx`) and the header body run under Next
 * (as server components) and in the browser (Vite), so it is easy to add an import that works under
 * Next but drags session, storage or Next itself into the SPA bundle.
 *
 * This test starts from every SPA entry (src/spa/** and each body), follows the runtime imports the
 * way Vite resolves them (same aliases as vite.config.ts), and fails if it reaches a forbidden module.
 * `import type` and imports whose bindings are all `type` are erased by the compiler and not followed.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const SHIMS = join(SRC, 'spa/shims');

/** Same as `resolve.alias` in vite.config.ts. */
const ALIASES: [RegExp, string][] = [
  [/^@\/i18n\/routing$/, join(SHIMS, 'routing.tsx')],
  [/^next\/navigation$/, join(SHIMS, 'next-navigation.ts')],
  [/^next-intl\/server$/, join(SHIMS, 'next-intl-server.ts')],
  [/^next-intl$/, join(SHIMS, 'next-intl.ts')],
];

/** Source folders that are server-only. `storage/types.ts` is shared constants and types, allowed. */
const FORBIDDEN_DIRS = ['auth', 'server', 'storage', 'lib/views'].map((d) => join(SRC, d) + '/');
const ALLOWED_FILES = new Set([join(SRC, 'storage/types.ts')]);
/** Packages that must not reach the browser bundle (Next itself, the DB client, Node built-ins). */
const FORBIDDEN_PACKAGES = /^(next|next\/.*|next-intl(\/.*)?|@opennextjs\/.*|@libsql\/.*|server-only|hono(\/.*)?|node:.*)$/;
/** Specific server-only files outside the folders above. */
const FORBIDDEN_FILES = new Set(['lib/api.ts', 'lib/api-core.ts', 'lib/api-route.ts', 'lib/readings.ts'].map((f) => join(SRC, f)));

function walk(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p, keep);
    return keep(name) ? [p] : [];
  });
}

const isSource = (name: string) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);

/** Entries: the SPA's own code and every page body (also reached from routes.tsx, but listed so a new body is checked even before it is routed). */
const ENTRIES = [
  ...walk(join(SRC, 'spa'), isSource),
  ...walk(join(SRC, 'app'), (n) => n === 'body.tsx'),
  join(SRC, 'components/layout/HeaderBody.tsx'),
];

/** Runtime module specifiers of a file: value imports, side-effect imports, re-exports, dynamic `import('...')`. */
function runtimeSpecifiers(file: string, code = readFileSync(file, 'utf8')): string[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const typeOnly =
        clause &&
        (clause.isTypeOnly ||
          (!clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((e) => e.isTypeOnly)));
      if (!typeOnly) out.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) out.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** A file path for source specifiers, `{ pkg }` for packages. Non-code files (css, svg, json) resolve to null. */
function resolve(spec: string, from: string): string | { pkg: string } | null {
  for (const [re, target] of ALIASES) if (re.test(spec)) return target;
  let base: string;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = join(dirname(from), spec);
  else return { pkg: spec };
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(cand) && statSync(cand).isFile()) return /\.tsx?$/.test(cand) ? cand : null;
  }
  throw new Error(`cannot resolve '${spec}' from ${relative(SRC, from)}`);
}

interface Violation {
  module: string;
  /** Import chain from an entry, for the failure message. */
  via: string[];
}

function findViolations(): { violations: Violation[]; reached: number } {
  const seen = new Map<string, string[]>(); // file → chain that reached it
  const violations: Violation[] = [];
  const queue: string[] = [];
  for (const e of ENTRIES) {
    seen.set(e, [relative(SRC, e)]);
    queue.push(e);
  }
  while (queue.length) {
    const file = queue.shift()!;
    const chain = seen.get(file)!;
    for (const spec of runtimeSpecifiers(file)) {
      const r = resolve(spec, file);
      if (r === null) continue;
      if (typeof r !== 'string') {
        if (FORBIDDEN_PACKAGES.test(r.pkg)) violations.push({ module: r.pkg, via: chain });
        continue;
      }
      if (seen.has(r)) continue;
      const next = [...chain, relative(SRC, r)];
      if (!ALLOWED_FILES.has(r) && (FORBIDDEN_FILES.has(r) || FORBIDDEN_DIRS.some((d) => r.startsWith(d)))) {
        violations.push({ module: relative(SRC, r), via: chain });
        seen.set(r, next); // report once, do not follow
        continue;
      }
      seen.set(r, next);
      queue.push(r);
    }
  }
  return { violations, reached: seen.size };
}

describe('SPA bundle has no server code', () => {
  it('no SPA entry or page body reaches auth, storage, server, views, Next or Node modules', () => {
    const { violations } = findViolations();
    expect(violations.map((v) => `${v.module}  ←  ${v.via.join(' → ')}`)).toEqual([]);
  });

  it('checks every page body and follows the graph (sanity)', () => {
    expect(ENTRIES.filter((e) => e.endsWith('body.tsx')).length).toBeGreaterThanOrEqual(14);
    expect(findViolations().reached).toBeGreaterThan(100);
  });

  it('type-only imports are not followed, value imports are', () => {
    const specs = (code: string) => runtimeSpecifiers('x.tsx', code);
    expect(specs("import type { A } from 'a';")).toEqual([]);
    expect(specs("import { type A, type B } from 'a';")).toEqual([]);
    expect(specs("export type { A } from 'a';")).toEqual([]);
    expect(specs("import { A, type B } from 'a';")).toEqual(['a']);
    expect(specs("import D from 'a';")).toEqual(['a']);
    expect(specs("import 'a';")).toEqual(['a']);
    expect(specs("export { A } from 'a';")).toEqual(['a']);
    expect(specs("const m = () => import('a');")).toEqual(['a']);
  });

  it('a body that imports server code is caught', () => {
    const file = join(SRC, 'app/[locale]/__probe__/body.tsx');
    const spec = runtimeSpecifiers(file, "import { sessionUser } from '@/auth';")[0];
    const r = resolve(spec, file);
    expect(typeof r === 'string' && FORBIDDEN_DIRS.some((d) => r.startsWith(d))).toBe(true);
  });
});
