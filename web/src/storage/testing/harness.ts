/**
 * ストレージ層のテストの土台。
 *
 * `migrations/*.sql` を順に流して、本番と同じスキーマの上で `Repository` を作る。
 * **スキーマをテスト側に書き写さない**のが要点で、写すと migration を足した時に
 * テストだけが古いスキーマで緑になり、いちばん困る形の見落としが起きる。
 *
 * D1 の上限の再現は `./d1-fake` が持っている。ここはその上に
 * 「毎回まっさらな DB を用意する」「よく使う下ごしらえ」を足すだけ。
 */

import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { createD1Repository } from '../d1';
import { uid } from '../d1/shared';
import type { CanvasInput, Project, Repository, Source, User } from '../types';
import { FakeD1Database } from './d1-fake';

/** このファイルからの相対で引く。テストの起動ディレクトリに依存させないため。 */
const MIGRATIONS_DIR = fileURLToPath(new URL('../../../migrations/', import.meta.url));

/**
 * `migrations/` を名前順に全部流す。**一覧を書き並べない**ので、
 * 新しい migration を足した人が何もしなくてもテストがそれを見る。
 */
export function applyMigrations(sqlite: DatabaseSync): string[] {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files) sqlite.exec(readFileSync(MIGRATIONS_DIR + f, 'utf8'));
  return files;
}

export interface TestRepo {
  repo: Repository;
  /** バインド変数の個数を検査したい時に使う (`db.maxBoundParameters()`)。 */
  db: FakeD1Database;
  close(): void;
}

/** まっさらなスキーマの上に `Repository` を 1 つ作る。テストごとに呼ぶこと。 */
export function createTestRepo(): TestRepo {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const db = new FakeD1Database(sqlite);
  return { repo: createD1Repository(db), db, close: () => db.close() };
}

/** テスト用の利用者。google_sub が同一性の鍵なので、そこだけずらせばよい。 */
export async function seedUser(
  repo: Repository,
  sub: string,
  name = sub,
  email = `${sub}@example.invalid`,
): Promise<User> {
  return repo.upsertGoogleUser({ googleSub: sub, email, name, picture: null });
}

export interface SeededProject {
  owner: User;
  project: Project;
  source: Source;
  /** 最初のコマの ID (ランダム)。 */
  canvasId: string;
  imageUrl: string;
}

/**
 * コマの画像 URL。**コマ ID は画像 URL からだけ導く**ので、別プロジェクトの
 * 下ごしらえで同じ URL を使うと ID がぶつかる。tag で必ず分けること。
 */
export const canvasUrl = (tag: string, index: number): string =>
  `https://example.invalid/${tag}/${index}.jpg`;

/**
 * 「所有者 + プロジェクト + 史料 + コマ 1 枚」まで用意する。
 * ほとんどのテストがここから始まるので、毎回書かずに済むようにまとめてある。
 */
export async function seedProject(repo: Repository, tag = 'a'): Promise<SeededProject> {
  const owner = await seedUser(repo, `owner-${tag}`, '所有者');
  const project = await repo.createProject(owner.id, `テスト史料群 ${tag}`, '');
  const source = await repo.createSource({ projectId: project.id, title: '史料 A' });
  const imageUrl = canvasUrl(tag, 0);
  const canvasId = await seedCanvas(repo, project.id, source.id, owner.id, imageUrl);
  return { owner, project, source, canvasId, imageUrl };
}

/** コマを 1 枚足す。ID はランダム (本番の新規コマと同じ)。同じコマを再登録したいテストは、返った ID を `overrides.id` に渡す。 */
export async function seedCanvas(
  repo: Repository,
  projectId: string,
  sourceId: string,
  userId: string,
  imageUrl: string,
  overrides: Partial<CanvasInput> = {},
): Promise<string> {
  const id = overrides.id ?? uid();
  await repo.upsertCanvas(
    projectId,
    {
      sourceId,
      label: 'オモテ',
      sortOrder: 0,
      imageUrl,
      width: 2000,
      height: 3000,
      ...overrides,
      id,
    },
    userId,
  );
  return id;
}

/** 文字の入力を n 個作る。矩形は縦に並べ、読み順もそのまま振る。 */
export function makeChars(
  n: number,
  text: (i: number) => string = () => '文',
): { b: [number, number, number, number]; text: string; detScore: number; readingOrder: number }[] {
  return Array.from({ length: n }, (_, i) => ({
    b: [100, 100 + i * 40, 160, 160 + i * 40] as [number, number, number, number],
    text: text(i),
    detScore: 0.9,
    readingOrder: i,
  }));
}
