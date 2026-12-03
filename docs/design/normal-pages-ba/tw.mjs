// Before の HTML に出てくるクラスだけを、アプリと同じ Tailwind と色の定義でコンパイルする。
// node_modules は本体のチェックアウトのものを借りる (この worktree に npm ci しなくて済むように)。
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mainWeb = resolve(here, '../../../../../web');
const require = createRequire(mainWeb + '/package.json');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');

const input = `
@import 'tailwindcss' source(none);
@source "${process.argv[2]}";
@custom-variant dark (&:where(.dark, .dark *));
@theme {
  --color-brand-50: #eef7fe; --color-brand-100: #d6ecfd; --color-brand-400: #3ca2f1;
  --color-brand-500: #0b8bee; --color-brand-600: #096fbe; --color-brand-700: #0b5a99;
  --color-brand-900: #0b2b5f; --color-accent-400: #ffd733; --color-accent-500: #ffcd00;
}`;

const r = await postcss([tailwind({ base: mainWeb, optimize: { minify: true } })]).process(input, {
  from: mainWeb + '/design-ba-input.css',
});
process.stdout.write(r.css);
