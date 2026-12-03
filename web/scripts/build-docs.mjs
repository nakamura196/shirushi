#!/usr/bin/env node
/**
 * `docs/*.md` をアプリに埋め込む。
 *
 * ## なぜ生成するのか
 *
 * 配備先は Cloudflare Workers で、**実行時にファイルを読む手段が無い**（fs が無い）。
 * かといって md の中身を画面に書き写すと、docs と画面が別々に古くなる。
 * そこでビルド時に 1 つの TS へ畳んで、**正本は `docs/*.md` のまま**にする。
 *
 * ## なぜリンクで済ませないのか
 *
 * 最初はトップから GitHub の docs へ飛ばしていたが、**リポジトリが private なので
 * 誰も開けなかった**。参加者に読ませたい文書を、参加者が読めない場所に置いていた。
 *
 * 足したい文書は下の `DOCS` に 1 行足すだけ。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');

/** slug → 元ファイル。slug がそのまま `/docs/<slug>` の URL になる。 */
const DOCS = [
  { slug: 'usage', file: 'docs/USAGE.md', ja: '使い方', en: 'Usage guide' },
];

const entries = DOCS.map((d) => {
  const body = readFileSync(join(repo, d.file), 'utf8');
  return { ...d, body };
});

const out = `// **生成物。直接編集しない。** 元は docs/*.md で、scripts/build-docs.mjs が畳む。
// 足したい文書は scripts/build-docs.mjs の DOCS に 1 行足す。

export interface Doc {
  slug: string;
  /** 元ファイル (リポジトリ内の位置。編集する人向けの手掛かり) */
  file: string;
  ja: string;
  en: string;
  body: string;
}

export const DOCS: Doc[] = ${JSON.stringify(entries, null, 2)};

export const findDoc = (slug: string): Doc | undefined => DOCS.find((d) => d.slug === slug);
`;

mkdirSync(join(here, '..', 'src', 'content'), { recursive: true });
writeFileSync(join(here, '..', 'src', 'content', 'docs.generated.ts'), out);
console.log(`docs: ${entries.map((e) => e.slug).join(', ')} を埋め込みました`);
