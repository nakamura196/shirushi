/**
 * Every Next entry that reaches session or storage code must register the Next request-context
 * provider (server/next-context.ts). If one is missed, that page or route throws
 * "No request context" in production. This test finds such files statically.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** Modules whose code calls requestContext() (directly or through auth/index). */
const NEEDS_CONTEXT = /from '@\/(storage|auth|auth\/session|auth\/login|lib\/readings)'/;
const PROVIDES_CONTEXT = /import '@\/server\/next-context';|from '@\/lib\/api'/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

/** Drop `import type ...` lines: they are erased at build time and run nothing. */
function runtimeImports(source: string): string {
  return source
    .split('\n')
    .filter((line) => !/^import type /.test(line))
    .join('\n');
}

describe('Next entries register the request-context provider', () => {
  it('every app/ and components/ file that reaches session or storage imports server/next-context', () => {
    const missing = [...walk(join(SRC, 'app')), ...walk(join(SRC, 'components'))]
      .filter((file) => {
        const src = runtimeImports(readFileSync(file, 'utf8'));
        return NEEDS_CONTEXT.test(src) && !PROVIDES_CONTEXT.test(src);
      })
      .map((file) => relative(SRC, file));
    expect(missing).toEqual([]);
  });

  it('lib/api.ts registers it (API routes rely on that)', () => {
    expect(readFileSync(join(SRC, 'lib/api.ts'), 'utf8')).toMatch(/^import '@\/server\/next-context';$/m);
  });

  it('Next-free modules do not import it', () => {
    for (const file of ['auth/index.ts', 'auth/session.ts', 'auth/login.ts', 'storage/index.ts', 'lib/readings.ts', 'lib/api-core.ts', 'lib/api-route.ts', 'lib/metadata.ts', 'server/http.ts']) {
      const src = readFileSync(join(SRC, file), 'utf8');
      expect(src, file).not.toMatch(/next-context|from 'next\/|@opennextjs|from '\.\/api'|from '@\/lib\/api'/);
    }
  });
});
