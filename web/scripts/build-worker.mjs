/**
 * 推論ワーカを esbuild で単体バンドルし、public/workers/ に出す。
 *
 * なぜバンドラ任せにしないか:
 *   `new Worker(new URL('./x.worker.ts', import.meta.url))` はバンドラ固有の記法で、
 *   Next 16 の既定バンドラ (Turbopack) では実行時に
 *   `__turbopack_context__.x is not a function` で落ちる。
 *   事前に素の .js へ焼いておけば、Turbopack でも webpack でも本番ビルドでも同じように動く。
 *
 * onnxruntime-web は実行時に CDN から import する作りなので、ここではバンドルされない
 * (src/inference/ort.ts を参照)。出力は数十 KB に収まる。
 *
 *   node scripts/build-worker.mjs           # 1 回ビルド
 *   node scripts/build-worker.mjs --watch   # ワーカを編集しながら開発する時
 */
import { build, context } from 'esbuild';
import { mkdir } from 'node:fs/promises';

const OUT = 'public/workers/segment.worker.js';

const options = {
  entryPoints: ['src/inference/worker/segment.worker.ts'],
  outfile: OUT,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  sourcemap: true,
  // onnxruntime-web は型のみの import。実体は実行時に CDN から取るのでバンドル対象外。
  external: ['onnxruntime-web'],
  logLevel: 'info',
};

await mkdir('public/workers', { recursive: true });

if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
  console.log(`[build-worker] watching → ${OUT}`);
} else {
  await build(options);
  console.log(`[build-worker] built → ${OUT}`);
}
