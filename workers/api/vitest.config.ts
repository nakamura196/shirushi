import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const web = (p: string) => fileURLToPath(new URL(`../../web/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: { '@': web('src') },
  },
  test: {
    environment: 'node',
    projects: [
      { extends: true, test: { name: 'worker', include: ['src/**/*.test.ts'] } },
      {
        // web's API route tests, run through this Worker (src/route-dispatch.setup.ts).
        extends: true,
        test: {
          name: 'routes-via-hono',
          root: web('.'),
          include: ['src/server/routes/**/*.test.ts'],
          exclude: ['src/server/routes/routes-table.test.ts'],
          setupFiles: [fileURLToPath(new URL('./src/route-dispatch.setup.ts', import.meta.url))],
        },
      },
    ],
  },
});
