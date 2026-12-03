/**
 * 文言の読み込み。**機能ごとにファイルを分けて、読み込む時に 1 つに畳む。**
 *
 * 以前は `messages/{locale}.json` 1 枚だった。1 枚だと、別々の機能を同時に
 * 進めている人 (エージェント) が全員この 1 ファイルの真ん中を書き換えることになり、
 * 衝突の温床になる。機能ごとにファイルを分ければ、普段は自分のファイルしか触らない。
 *
 * 追加のしかた (docs/PARALLEL_WORK.md):
 *   1. `messages/ja/<機能>.json` と `messages/en/<機能>.json` を作る
 *   2. 下の FRAGMENTS に名前を 1 つ足す (追記だけなので衝突しても直しやすい)
 *
 * 各ファイルは**完成形のツリーの一部**を持つ。畳む時は同じ名前空間を深く合成するので、
 * `Studio.search` と `Studio.editor` を別ファイルに置ける。
 * **同じキーを 2 つのファイルに書かないこと** (後勝ちになり、どちらが効いているか読めなくなる)。
 */

const FRAGMENTS = ['common', 'projects', 'editor', 'search', 'keys', 'review', 'text', 'social', 'gallery', 'workflow', 'metadata', 'export', 'fields', 'login', 'notes', 'geo'] as const;

type Tree = { [key: string]: string | Tree };

const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null;

/**
 * 2 つのツリーを深く合成する。
 *
 * **引数を書き換えないこと。** `import()` が返すのはモジュールキャッシュ上の
 * オブジェクトそのもので、合成先として使い回すと共通ファイルの中身に
 * 他のファイルの内容が混ざったまま残る (Worker ではリクエストを跨いで残る)。
 */
function merge(a: Tree, b: Tree): Tree {
  const out: Tree = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const cur = out[k];
    out[k] = isTree(v) && isTree(cur) ? merge(cur, v) : v;
  }
  return out;
}

export async function loadMessages(locale: string): Promise<Tree> {
  const parts = await Promise.all(
    FRAGMENTS.map(async (name) => (await import(`./${locale}/${name}.json`)).default as Tree),
  );
  return parts.reduce<Tree>((acc, p) => merge(acc, p), {});
}
