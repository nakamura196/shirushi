/**
 * The route table (Hono) and the Next entries are generated from the handlers in this folder
 * (scripts/gen-routes.mjs). These tests fail when a generated file is stale, and check that
 * each Next entry exports the very same function the Hono Worker mounts.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { check } from '../../../scripts/gen-routes.mjs';
import { ROUTES } from './table';

const HERE = __dirname;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

describe('generated route files', () => {
  it('are up to date (run `npm run routes` if this fails)', () => {
    expect(check()).toEqual([]);
  });

  it('Next entries export the same functions as the table', async () => {
    for (const r of ROUTES) {
      const next = (await import(`../../app/${r.file.replace(/\.ts$/, '')}`)) as Record<string, unknown>;
      for (const m of r.methods) {
        expect(next[m], `${r.file} ${m}`).toBe(r.mod[m]);
      }
    }
  });

  it('paths are unique and use Hono parameters', () => {
    const paths = ROUTES.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(p).not.toMatch(/\[|\]/);
    expect(paths).toContain('/api/v1/canvases/:id/snapshots/:snapshotId');
  });
});

describe('handlers do not depend on Next', () => {
  it('no file under server/routes imports next, next-intl, OpenNext or server/next-context', () => {
    const bad = walk(HERE).filter((f) =>
      /from 'next[/'-]|from 'next'|@opennextjs|next-context|from '@\/lib\/api'/.test(readFileSync(f, 'utf8')),
    );
    expect(bad).toEqual([]);
  });
});
