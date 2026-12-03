# 協働・レビュー・履歴・ゲーミフィケーションの設計

「みんなで翻刻」「Omeka S / Scripto」を参照しながら、この環境に何を足すかを整理する。
**結論を先に書くと、参照先の機能をそのまま移植してはいけない。** 成果物の単位が違うため。

## 0. 大前提: 成果物の単位が違う

| | みんなで翻刻 | Scripto (Omeka S) | 注記スタジオ |
|---|---|---|---|
| 成果物 | コマ 1 枚の**翻刻テキスト** | media 1 件の**翻刻テキスト** | 文字 1 個ずつの **bbox + 文字** |
| 記法 | 縦書き・ルビ・踊り字・割書 | wiki 記法 (MediaWiki) | 無し |
| 版管理 | テキストの版 | MediaWiki の版履歴 | `activity` の追記ログ |
| 差分 | 行単位の文字列 diff | wiki の diff | **未実装（データはある）** |
| 出口 | 読める翻刻 | Omeka S のメタデータ | **学習データ (`fixed` / `rejected`)** |

参照先の機能（添削希望・編集コメント・差分表示・あっぱれ）は、すべて
**「テキストの版」が単位**になっている。こちらには今その単位が無い。

一方でこちらにしか無い強みがある。**差分が bbox 付きで文字単位に取れる**こと。
「この字がこう直った」を画像を並べて見せられるのは、行単位の文字列 diff にはできない。
移植ではなく、この強みの側で同じ目的を果たす形にする。

そして最大の違いが**出口**。みんなで翻刻の成果物は人が読む翻刻だが、こちらの成果物は
**再学習の教師データ**。この差がゲーミフィケーションの設計を根本から変える (§3)。

## 1. 履歴と差分 — 記録済み。出す口を作る

`activity` は `before_json` / `after_json` を持ち、11 種の `kind` を 9 本の API ルートから
書いている。**足りないのは読み出し側だけ。**

### 1.1 すぐ作れるもの

- `GET /api/v1/canvases/{id}/activity` … コマの履歴 (`listActivity` が既にある)
- `GET /api/v1/projects/{id}/activity` … プロジェクト全体の履歴
- コマ編集画面の履歴パネル … **bbox 付きの差分表示**。`before.b` と `after.b` から
  画像の該当領域を切り出して「前 → 後」を並べる。これが文字単位アノテーション固有の見せ方
- `CREATE INDEX idx_activity_user ON activity(project_id, user_id, id DESC)`
  … 貢献集計用。§3 の前提

### 1.2 巻き戻し (revert) には作りが足りない

`activity` は 1 件ずつの追記なので、「このコマを 2 時間前の状態に戻す」は
全件の逆再生になる。加えて `canvas.infer` は**集計しか残していない**
(`annotations/route.ts:88` の `after: result`)。`replaceMachineChars` で消えた `auto` char の
中身が残らないので、**再推論の取り消しは原理的に不可能**。

対処は 2 案。

| 案 | 内容 | 評価 |
|---|---|---|
| A. スナップショット | `canvas.infer` / `canvas.import` の直前に char/kao 全件を JSON で 1 行残す | 破壊的操作の前だけなので件数は少ない。**推奨** |
| B. 完全な版管理 | 書き込みのたびにコマ全体の版を作る | D1 の行数が跳ねる。文字単位編集とは相性が悪い |

A なら「再推論を取り消す」「一括インポートを取り消す」という、実際に困る操作だけを
戻せる。1 文字ずつの巻き戻しは `activity` の逆再生で足りる。

## 2. レビュー・ワークフロー (Scripto 由来) — 費用対効果が最も高い

Scripto では media ごとに **Not Started → Needs Review → Completed** と状態が進み、
**reviewer ロール**が approve / unapprove する。翻刻者は「完了」を*申告*できるが、
*承認*はできない。

現状のこちらは `canvases.status` が `untouched | in_progress | done` の 3 値で、
**editor なら誰でも `done` にできる。レビューの概念が無い。**

### 2.1 なぜこれを最優先にすべきか

テキスト層 (§4) より小さいのに、**学習データの品質に直結する**。

いま `export` は `provenance` が `fixed` / `rejected` の注記を全部返す
(`export/route.ts` の `isVerified`)。これは「誰か 1 人が触った」でしかない。
承認の段階があれば `--approved-only` が書けるようになり、
**「レビュア承認済みのコマの `fixed` だけを正例にする」**という選別ができる。

さらに §3 のゲーミフィケーションは、この「承認」が加点イベントになることで初めて
健全に設計できる。**先にこれを入れないと、ポイント制がデータを汚す。**

### 2.2 変更点

```
Role:            owner | reviewer | editor | viewer     ← reviewer を追加
CanvasStatus:    untouched | in_progress | needs_review | approved
```

| 遷移 | 誰が |
|---|---|
| `untouched → in_progress` | 自動 (最初の編集で) |
| `in_progress → needs_review` | editor（「完了」の**申告**） |
| `needs_review → approved` | **reviewer / owner のみ** |
| `needs_review → in_progress` | reviewer / owner（差し戻し。理由を `activity` に）。editor が行うと依頼の取り下げ |
| `approved → in_progress` | reviewer / owner（差し戻し。理由を `activity` に） |

- 既存の `done` は `approved` に読み替えて移行する
- `reviewer` は `editor` の権限を含み、加えて承認/差し戻しができる
- 承認は `activity` に `canvas.approve` / `canvas.reject` として残す（誰がいつ承認したか）
- Scripto は「全 media が approved なら item も approved」としている。こちらも
  source 単位の承認率を出す（既に `sources.nDone` がある）

## 3. ゲーミフィケーション — 一般論をそのまま入れると壊れる

みんなで翻刻には「ランキング」「あっぱれ」「レベル」がある。だがあちらの成果物は
**人が読む翻刻**で、こちらは**機械が学習する教師データ**。ここを混同すると失敗する。

### 3.1 やってはいけない設計

**「確定した文字数」に点を付けてはいけない。**
そうすると、推論結果を見ずに `Enter` を連打して `provenance` を `fixed` に変えるのが
最適戦略になる。量は増えるが `fixed` の意味が消え、`export` の出力が汚染される。
このプロジェクトでは、**誤ったポイント設計はそのまま学習データの毀損**になる。

### 3.2 このプロジェクト固有の 3 原則

1. **点は「承認された時点」で入る。** editor が `fixed` にした時点ではなく、reviewer が
   そのコマを `approved` にした時点で、翻刻者に遡って加点する。§2 が前提になる理由。
   量を稼いでも、雑なら承認されないので点にならない。

2. **`rejected` にも同額の点を付ける。** ここが他のクラウドソーシングと決定的に違う。
   ハードネガティブ（花押における草名・影字）は学習データの片翼だが、
   普通のポイント設計では「これは違う」と言う行為は無報酬になる。
   結果、誰も `rejected` を作らなくなり、検出器は系統的な誤検出を永久に学べない。
   **`rejected` を厚く評価するのは、この環境では飾りではなく要件。**

3. **レビュー自体を評価する。** 承認・差し戻しにも点を付ける。でないと誰も
   reviewer をやらず、§2 のワークフローがボトルネックになって止まる。

### 3.3 実装

専用テーブルは要らない。§1.1 のインデックスを張った `activity` の集計で足りる。

```sql
-- 貢献集計（project_id, user_id, id DESC のインデックスが効く）
SELECT user_id, kind, COUNT(*) FROM activity
 WHERE project_id = ? GROUP BY user_id, kind;
```

- **ランキング** … プロジェクト内 / 全体。期間を切る（通算だけだと新規参加者が入れない）
- **レベル** … 承認済み点数の対数。上限を作らない
- **バッジ** … 「初めての `rejected`」「花押 100 件」「レビュー 50 件」など、
  量ではなく**行動の種類**に付ける。§3.2 の 2 と 3 を行動として誘導するのが目的
- **印（手本 / 追認）** … 元は「あっぱれ」（みんなで翻刻由来の賛意）だったが、
  **単位が違うので作り替えた**（あちらはコマ 1 枚の翻刻＝1 人の仕事、こちらは注記 1 件）。
  賛意を集めても「誰の仕事が良かったか」にならない。いまは 2 つ:
  **手本**＝見本として残す（資料としての価値。学習データの選別にも効く）/
  **追認**＝他の人の判断への同意（ダブルチェックの軽い版）。**点にはせず表示だけ**にする。
  点にすると相互に押し合う談合が発生し、ランキングが機能しなくなる

数字はキャッシュする。集計を毎回走らせない（`projects.revision` が変わった時だけ再計算）。

## 4. テキスト層 — ここだけ別格に大きい

みんなで翻刻の中核（翻刻エディタ・添削希望・編集コメント）を本当に持ってくるなら、
**コマごとの翻刻テキスト**という単位を新設する必要がある。

```
canvas_texts(canvas_id, revision, body, author_id, created_at)
```

- `chars` を `reading_order` で並べれば初版は生成できる。だが**行構造が無い**ので、
  改行位置は別途持つ必要がある（`chars` に `line_no` を足すか、テキスト側を正とするか）
- ルビ・踊り字・割書・虫損などの記法を決める必要がある。みんなで翻刻の記法に
  合わせるのが移行性の面では有利
- **char 層とテキスト層の同期をどちらが正とするか**が最大の設計判断。
  双方向に同期させると、片方を直したときにもう片方が壊れる典型的な事故になる

工数も設計リスクも §1〜§3 の合計を超える。**別途、単独で判断すべき項目**として切り離す。

## 5. 順序

| | 内容 | 規模 | 依存 | 状態 |
|---|---|---|---|---|
| 1 | 履歴 API + bbox 差分パネル + インデックス | 小 | 既存データのみ | **済** |
| 2 | レビュー・ワークフロー (`reviewer` / `needs_review` / `approved`) | 小〜中 | — | **済** |
| 3 | 破壊的操作のスナップショットと取り消し | 小 | 1 | 未 |
| 4 | 貢献集計・ランキング・レベル・バッジ | 中 | 1, 2 | 集計 API のみ |
| 5 | コメント / 添削希望 / 通知 | 中 | 2 | 未 |
| 6 | テキスト層（翻刻テキスト・記法） | 大 | 別途判断 | 未 |

1 と 2 は独立なので並行できる。**4 は 2 より先にやってはいけない**（§3.1）。

### 1・2 で入ったもの

| 追加 | 場所 |
|---|---|
| `reviewer` ロール、`needs_review` / `approved` | `storage/types.ts`、`0002_review_workflow.sql` |
| 遷移規則（純関数・全組み合わせをテスト） | `domain/review.ts` / `review.test.ts` |
| 承認 API と権限判定 | `api/v1/canvases/[id]/route.ts` |
| 履歴の読み出し（カーソルページング） | `api/v1/canvases/[id]/activity`、`api/v1/projects/[id]/activity` |
| 貢献集計（`?summary=1`） | 同上。`idx_activity_user` が効く |
| bbox 差分パネル | `components/HistoryPanel.tsx` |
| 承認済みだけの書き出し | `api/v1/projects/[id]/export?approved=1` |
| 承認・差し戻し・申告の UI | `EditorClient.tsx` の `ReviewControls` |

### 4 に進む時に残っている作業

集計 API (`contributions`) は入っているが、**画面とバッジはまだ無い**。作る時は §3.2 の
3 原則（承認された時点で加点 / `rejected` にも同額 / レビュー自体も評価）を
そのまま実装に落とすこと。`Contribution` が `edits` / `rejects` / `reviews` を
別々の列で返しているのは、表示側でこの 3 つを並べさせるため。

## 出典

- [みんなで翻刻](https://honkoku.org/) — AI くずし字認識、コミュニティ機能、翻刻エディタ、KuLA 連携
- [E2353 – みんなで翻刻：歴史資料の市民参加型翻刻プラットフォーム](https://current.ndl.go.jp/e2353)
- [みんなで翻刻ウィキ](https://wiki.honkoku.org/) — プロジェクト / コレクション / 特殊記法 / フォーラム
- [Scripto Projects — Omeka S User Manual](https://omeka.org/s/docs/user-manual/modules/scripto/scriptoproject/) — reviewer ロール、approve / unapprove
- [Set up Scripto — Omeka S User Manual](https://omeka.org/s/docs/user-manual/modules/scripto/)
