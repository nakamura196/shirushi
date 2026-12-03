# 複数人・複数エージェントで同時に触るための約束

同じチェックアウトで別々の機能を同時に進めると、**大きな共有ファイルの奪い合い**で壊れる。
このプロジェクトで実際に起きたのは次の形:

- 一方が `storage/types.ts` の契約 (`Role` に `reviewer` を追加) を変え、まだ
  `d1.ts` / `lib/api.ts` に波及していない**途中状態**を、もう一方が typecheck して
  「自分の変更が壊した」と誤認する
- 両方が `messages/ja.json` の真ん中に別々のキーを足す
- 両方が `d1.ts` の末尾にメソッドを足す

以下は「普段は自分のファイルしか触らない」ようにするための形。

## 0. まず worktree を分ける

同じチェックアウトを 2 人（2 エージェント）で共有しない。**1 エージェント = 1 worktree =
1 ブランチ**にする。共有すると、互いの未コミット編集が混ざり、生成物
（`node_modules` / `public/workers` / `.wrangler/state`）の再生成が衝突し、
片方の commit がもう片方の書きかけを巻き込む。

```sh
./scripts/worktree.zsh add <topic>      # 作成 + npm ci + D1 マイグレーション + ポート割当
./scripts/worktree.zsh list             # 一覧（割り当てポート付き）
./scripts/worktree.zsh remove <topic>   # 片付け
```

| | 扱い |
|---|---|
| ブランチ | worktree ごとに 1 本。統合は main への merge |
| ポート | 3011 から自動割当。`.env.local` の `SHIRYO_PORT` で渡す（**追跡ファイルは書き換えない**） |
| D1 | worktree ごとに `.wrangler/state` が分かれる = 空の DB。作成時に migrate 済み |
| `node_modules` | 共有されない。worktree ごとに `npm ci`（スクリプトが実行する） |
| 画像プロキシ | **1 つを全員で共用**してよい（状態を持たない）。8788 で 1 つ起動しておく |
| OAuth | リダイレクト URI はポートまで一致が要る。ログインを使う worktree のポートを Google 側にも登録する。型チェックとテストだけなら不要 |

作業ツリーが汚れていると `add` は止まる。**未コミットの変更は新しい worktree に入らない**
ため、気づかずに進めると後で「あるはずの変更が無い」になる。他のエージェントが編集中の
ことも多いので、承知のうえなら `ALLOW_DIRTY=1` を付ける。

### 分け方

**触るファイル集合が重ならない単位**で割る。上の表のとおり、機能を足す作業はほぼ新規
ファイルに閉じるので、機能同士は並行させてよい。並行させてはいけないのは次の 2 つ。

- **スキーマ変更**（`web/migrations/`）。連番がぶつかるうえ、`d1/*.ts` の複数スライスに
  波及する。1 本ずつ直列で入れる
- **共有ファイルの構造変更**（`storage/types.ts` の作り直し、`shared.ts`、`openapi-spec.ts`
  の再編）。追記なら並行してよいが、作り直しは静止させてから

## 1. 機能を足す時に触るファイル

新しい機能 (例: 検索) を足す時の標準的な内訳。**★ が共有ファイル**で、それ以外は新規。

| 層 | ファイル | 共有か |
|---|---|---|
| ドメインの純関数 | `src/domain/<機能>.ts` + `.test.ts` | 新規 |
| ストレージの契約 | `src/storage/types.ts` に `<機能>Repo` interface を 1 つ | ★ 追記のみ |
| ストレージの実装 | `src/storage/d1/<機能>.ts` | 新規 |
| 合成 | `src/storage/d1.ts` の `createD1Repository` | ★ 1 行 |
| API | `src/app/api/v1/.../route.ts` | 新規 |
| API のテスト | `src/app/api/v1/.../route.test.ts` (`lib/testing/route-harness.ts` を使う) | 新規 |
| API 仕様 | `src/lib/openapi-spec.ts` | ★ 追記のみ |
| 画面 | `src/app/[locale]/.../page.tsx` + `<機能>Client.tsx` | 新規 |
| 文言 | `src/messages/{ja,en}/<機能>.json` | 新規 |
| 文言の登録 | `src/messages/index.ts` の `FRAGMENTS` | ★ 1 行 |
| CLI のコマンド | `cli/kuzushiji_studio/commands/<機能>.py` | 新規 |
| CLI の登録 | `cli/kuzushiji_studio/commands/__init__.py` の `COMMANDS` | ★ 1 行 |

共有ファイルへの変更を**追記だけ**に抑えられれば、同時に編集されてもほぼ衝突しない。

## 2. ストレージはスライスの合成

`Repository` は「中核 + 機能スライス」。スライスは別ファイルに実装がある。

```ts
// storage/types.ts
export interface SearchRepo { … }                 // ← 機能ごとに 1 つ
export interface Repository extends SearchRepo { … }

// storage/d1/search.ts
export function createSearchRepo(db: D1Database): SearchRepo { return { … } }

// storage/d1.ts
export function createD1Repository(db: D1Database): Repository {
  return Object.assign(new D1Repository(db), createSearchRepo(db));
}
```

新しいまとまった機能は、この形で `storage/d1/<機能>.ts` に足す。`d1.ts` 本体
(ユーザー・プロジェクト・コマ・注記・履歴) は**触らない**のが理想。

`d1.ts` は**もう実装を持たない**。スライスを並べるだけの 46 行で、機能を足す人が
ここを書き換えるのは import と合成の 2 行だけ。中核も同じ粒度に割ってある:

```
d1/shared.ts       共通の行マッパと小道具（ここは全員が読むので小さく保つ）
d1/users.ts        ユーザーと API キー
d1/projects.ts     プロジェクト・メンバー・招待
d1/sources.ts      史料
d1/canvases.ts     コマ
d1/annotations.ts  文字・花押の注記
d1/activity.ts     編集履歴
d1/search.ts / review.ts / snapshot.ts   機能スライス
```

スライス同士は呼び合わない。他スライスの 1 メソッドが要るだけなら、必要な列を引く
小さなヘルパを自分のファイルに置くこと（`annotations.ts` の `canvasProjectId` がその例）。

## 3. 文言は機能ごとのファイル

`messages/{locale}/<機能>.json` に、完成形ツリーの一部を書く。読み込み時に深く合成される
(`src/messages/index.ts`)。

- 同じキーを 2 つのファイルに書かない (後勝ちになる)
- ja と en は必ず同時に足す
- 上の 2 つは `src/messages/messages.test.ts` が落として教えてくれる

## 3.5. CLI も 1 コマンド 1 ファイル

`cli/kuzushiji_studio/commands/<機能>.py` に置き、次の 4 つを公開する。

```python
NAME = "search"
HELP = "字形検索 / 語句検索 / 花押検索 / 一覧"
def configure(parser): ...      # 固有の引数 (--url / --api-key は共通で付く)
def run(args) -> int: ...       # 実行して終了コードを返す
```

登録は `commands/__init__.py` の `COMMANDS` に 1 行。約束を満たしているかは
`cli/tests/test_cli.py` が全コマンドについて確かめる。

URL の組み立ては必ず `client.query()` を通すこと。検索語は日本語なので、
素の f-string で埋めると urllib が ASCII しか送れずに落ちる。

## 4. 契約を変える時 (ここだけは直列)

`storage/types.ts` の**既存の型を変える**変更 (`Role` に値を足す、`CanvasStatus` を
変える等) は、`d1.ts` / `lib/api.ts` / `auth/index.ts` / 画面まで波及するまでの間、
リポジトリ全体が typecheck を通らない。他の人の作業を止めるので:

- **契約の変更と波及は 1 回の作業でまとめて終わらせる** (途中で止めない)
- 始める前に一声かける。他の人は、その間 `tsc` のエラーを自分のせいだと思わない
- 型を**足す**だけ (新しい interface・新しいフィールド) なら波及しないので自由

## 5. 作業の分け方

- **触るファイル集合が重ならない単位**でタスクを割る。共有ホットファイル
  (`types.ts` の既存型、`d1.ts` 本体、`migrations/`) に触るタスク同士は直列にする
- 他のセッションの作業痕跡 (数分以内の mtime、`git status` の変動) を見つけたら、
  commit の前に止まって確認する
- 本気で並行させるなら `git worktree` で 1 エージェント = 1 worktree = 1 ブランチ
  (`git worktree add ../shiryo-studio-<topic> -b <topic>`)。object store は共有されるので
  安いが、**`node_modules` は共有されない**ので worktree ごとに `npm ci` が要る

## 6. 確認

共有ファイルを触ったら必ず全部走らせる。1 本にまとめてある:

```sh
./scripts/check.zsh           # 型・テスト・lint・CLI・契約 (数十秒)
./scripts/check.zsh --build   # 上に next build を足す (最後に 1 回)
```

中身は個別にも回せる。

| 何を見るか | コマンド |
|---|---|
| 契約と実装のずれ (**他人の途中状態もここに出る**) | `cd web && npm run typecheck` |
| ドメインの純関数・文言の整合 | `cd web && npm test` |
| React の規則 | `cd web && npm run lint` |
| CLI | `cd cli && python3 -m pytest -q` |

同じものを `.github/workflows/ci.yml` が push / PR で回す。**並行作業で最も効くのが
これ**で、「契約だけ変えて波及していない」状態は typecheck でしか捕まらない。
