# データモデル (D1 / SQLite)

このファイルが**唯一の契約**。実装は 3 箇所:

- SQL: `web/migrations/*.sql`
- TypeScript: `web/src/storage/types.ts` / `web/src/storage/d1.ts` (+ `d1/<スライス>.ts`)
- Python (CLI): `cli/kuzushiji_studio/schema.py`

変更する場合は 3 つとも直す。

## なぜ SQL なのか

当初は Firestore で設計していたが、yoyaku-board の基盤（Next.js + D1 + 自前 Google OAuth
+ API キー + next-intl + next-themes）を土台にできることが分かった時点で D1 に切り替えた。
Firestore を採用する主な根拠だった「認証・認可・API 層をゼロから書かずに済む」が、
その基盤の存在によって成立しなくなったため。

SQL に戻したことで、Firestore 版で強いられていた歪みが消えている:

| Firestore 版で必要だった対処 | D1 版 |
|---|---|
| 1 コマ 1 ドキュメント（読み取り課金が件数課金のため） | 1 文字 1 行。普通の正規化 |
| 文字を配列でなくマップで持つ（配列は部分更新できない） | 不要。行を UPDATE するだけ |
| 1 MiB のドキュメント上限を気にする | 上限なし |
| 招待キーを `emailKey()` で潰す（`.` `@` が使えない） | 小文字化した生のアドレスをそのまま |
| `topk` を保存しない（容量のため） | 同じ方針を維持（必要時に再推論） |

そして本題は**文字形の横断検索**。「この字の全字形を 57 万字から引く」は Firestore が
いちばん苦手な形だったが、SQL では `(project_id, text)` のインデックス 1 本で済む。
既存の文字形ビューアと同じことを、この環境の中で直接できる。

失うのは Firestore の**リアルタイム push**（`onSnapshot`）だけ。エディタは
`/api/v1/canvases/{id}/revision` を 15 秒ごとに見て変更を検知する。実際の校訂作業では
各人が別のコマを触るのが普通なので、これで足りる。同一コマの同時編集まで詰めるなら、
後から Durable Object を足せる。

## テーブル

```
users              Google アカウント (同一性は sub で見る。メールは変わりうる)。is_admin = サイト全体の管理者
api_keys           プログラムからのアクセス。平文は保存せず SHA-256 のみ
projects           プロジェクト。revision は変更検知用の単調増加値
project_members    (project_id, user_id) → role: owner | reviewer | editor | viewer
project_invites    (project_id, email) → role。未ログインの相手を招待しておく
project_api_keys   プロジェクトの連携用キー (0028)。人に付かず、そのプロジェクトの書き出しを読むだけ。SHA-256 のみ
sources            史料 (複数コマをまとめる単位)
canvases           コマ。画像は保存せず URL とメタだけ
chars              文字 1 件 1 行
kaos               花押 1 件 1 行
activity           編集履歴 (追記のみ)
```

### `canvases` — 画像は保存しない

登録するのは URL と、それを検証するための最小限のメタだけ。

| 列 | 意味 |
|---|---|
| `id` | ランダムな UUID (0035 以降の新規コマ)。それ以前のコマは `sha256(iiif_canvas_id ?? image_url)` の先頭 20 hex のまま。**ID は不透明な値として扱う** |
| `image_url` | 原寸画像の URL。同一性の基準 |
| `width` / `height` | **原寸ピクセル。注記の座標の基準なので必須** |
| `sha256` | 登録時の画像ハッシュ。差し替え・リンク切れの検知用 |
| `thumb_data` | 数十 KB の data URI。リンク切れ後も一覧が壊れないための保険 |
| `detector` / `recognizer` | どのモデルが出した結果か。モデル更新後に辿れるように |
| `revision` | 変更検知。書き込みのたびに +1 |

**冪等性の要は、史料ごとの鍵 (`iiif_canvas_id`、無ければ `image_url`) の一意制約** (0035、
`idx_canvases_source_key`)。CLI で同じファイルを二度流しても、同じ史料の中では同じ鍵のコマは
同じ行を指すので重複しない。別の史料・別のプロジェクトとは ID が衝突しない。

### 座標系

`(x1, y1, x2, y2)` を**原寸ピクセルの整数**で持つ。正規化座標は使わない。
表示側は同じ行の `width` / `height` で割って正規化する。

### `provenance` — 出所の区別（最重要）

`chars` と `kaos` の両方が持つ。再学習の教師データを選別する鍵。

| 値 | 意味 | 再学習での使い道 |
|---|---|---|
| `auto` | ブラウザ推論。未検証 | — |
| `imported` | CLI / API で投入。未検証 | — |
| `fixed` | **人が確認・修正した** | 正例 |
| `rejected` | **人が「これは違う」と判定した** | **ハードネガティブ** |

`rejected` を削除ではなく明示的に残すのが要点。実データでの検証では、花押の誤検出 111 件の
主因が**草名**（自筆の草書署名）と**影字**（紙背への裏写り）という系統的なもの
だと分かっている。これらは `kaos.note` に理由付きで残り、`export` が
`yolo/negatives.jsonl` として書き出す。正例だけでは検出器はここを学べない。

再推論・再インポートでも `fixed` / `rejected` は**サーバ側で保持される**
(`replaceMachineChars` / `bulkInsertAnnotations`)。校訂結果を消さないため。

### `auto_text` / `auto_x1..auto_y2` — モデルが何と読んだか

`chars` だけが持つ（migration 0006）。**`provenance` が「誰の値か」を表すのに対し、
こちらは「モデルの値そのもの」を残す。**

| 列 | 意味 |
|---|---|
| `auto_text` | モデルが出した読み。`NULL` = 機械由来ではない（人が手で足した）か、履歴から復元できなかった行。`''` は「検出はしたが読みを出さなかった」で `NULL` とは別 |
| `auto_x1..auto_y2` | 人が矩形を動かした場合の、**動かす前** の位置。動かしていなければ `NULL`（現在値がそのまま機械の値なので二重に持たない）。4 列とも同時に入る |

**なぜ要るか。** 人が「侯」→「候」と直すと `text` が上書きされ、モデルの出力は `chars` から
消えていた。残っていたのは `activity.before_json` だけ。ところが**再学習でいちばん価値が
あるのは「モデルの出力と正解の対」**で、単なる正解ラベルより「どこをどう間違えたか」の対が
効く。花押で草名・影字を `rejected` として残しているのと同じ発想を、文字の読みにも入れた。

そして `activity` には**刈り込みの仕組みが無く無制限に増える**。教師データの核心を運用ログに
依存させたままにすると、「重いから古い履歴を消そう」となった瞬間に失われる。だから `chars`
自身に持たせる。

**保持の規則**（`storage/d1/annotations.ts`）:

- 入れる時に確定させる。`auto` / `imported` の行は投入時の `text` がそのまま `auto_text`。
  人が足した行（`addChar` の既定 `fixed`）は `NULL`
- **`updateChar` は `auto_*` を書き換えない。** ここが要。人が何度直しても最初の値が残る
- 矩形は `COALESCE(auto_x1, x1)` で**最初の移動の時だけ**控える。二度目以降は動かない。
  SQLite / D1 は `SET` の右辺を更新前の行で評価するので、同じ文の中で `x1` を読める
- `auto_text IS NULL` の行（人が足した文字）には矩形も控えない。機械の出力が無いのに
  人が置いた最初の位置を機械の値として記録すると嘘になる

**埋め戻し。** migration 0006 は `provenance IN ('auto','imported')` の行を埋める（現在値が
そのまま機械の値だから）。**既に人が直した行は `activity` から遡るしかない**:

```sh
node scripts/backfill_machine_origin.mjs --local --dry-run
node scripts/backfill_machine_origin.mjs --remote
```

その文字への **最初の** `char.edit` / `char.move` の `before_json` が、人が触る直前の状態
= モデルの出力。`before.st` が `fixed` / `rejected` なら、その時点で既に人の値だったという
ことなので埋めない。冪等（`UPDATE ... WHERE auto_text IS NULL`）なので二度流してよい。
**履歴が全部残っているうちにしか実行できない。**

**出口。** `/api/v1/projects/{id}/export` が文字に `at`（モデルの読み）/ `ab`（モデルの矩形。
人が動かした時だけ）を付けて返す。対を持たない行では**キーごと落とす** — 1 コマ 2 万字まで
許しているので、`null` を全行に載せると書き出しがそれだけで膨らむ。整形の規則は
`web/src/domain/origin.ts`（API ルートは Next.js の都合で `GET` 以外を export できないので、
テストできる純関数として外に出してある）。CLI (`shiryo-studio export`) は
`pairs.jsonl` に対だけを抜いて書き、`text_changed` / `box_moved` の旗を付ける。
`PUT /canvases/{id}/annotations` は `at` を受け取るので、書き出して入れ直しても対は失われない。

**単発追加 (`POST /canvases/{id}/chars`) も `provenance` / `detScore` / `recScore` /
`autoText` / `autoB` を明示的に受け取れる**（2026-09、C1「1 操作ずつの取り消し」で追加。
docs/WHY_NOT_CVAT.md §3）。通常の手描き追加ではどれも渡らず、既定どおり `provenance: 'fixed'`
になる。**取り消しが消した文字を元の姿で戻す時だけ**、エディタがこれらを明示して送る
（`EditorClient.tsx` の `restoreChar`）。`addChar`（`storage/d1/annotations.ts`）は
INSERT の時点でこれらの列をそのまま書き込むので、`updateChar` の「`auto_*` は後から
書き換えない」という不変条件とは衝突しない（INSERT は「後から」ではない）。
**id は新しく採番される** — 元の id をそのまま復元する経路は無い（docs/TODO.md §P）。

### `auto_person` / `auto_x1..auto_y2` — モデルが誰の花押だと言ったか

`kaos` が持つ（migration 0007）。**上の `chars` とまったく同じ仕組み**で、読みの代わりに
人物名を残す。設計を別に考えていないので、迷ったら `chars` 側の記述を読めばよい。

| 列 | 意味 |
|---|---|
| `auto_person` | モデル/インポート元が出した人物名。`NULL` = 機械由来ではない（人が手で足した）か、履歴から復元できなかった行。`''` は「検出はしたが人物名を出さなかった」で `NULL` とは別。**検出器だけを回した場合はこの `''` が普通の状態** |
| `auto_x1..auto_y2` | 人が矩形を動かした場合の、**動かす前** の位置。動かしていなければ `NULL`。4 列とも同時に入る |

**なぜ花押で特に効くか。** 花押には既知の系統的な誤検出が 2 つある（**草名** = 自筆の草書署名、
**影字** = 紙背からの裏写り）。これを `rejected` + 理由でハードネガティブとして残しているのは
「モデルがどう間違えたか」が学習に効くからで、**人物名の訂正もまったく同じ理屈**。
人が `person` を直すと上書きされ、モデルの言い分は `activity.before_json` にしか残らなかった。

**保持の規則**（`storage/d1/annotations.ts`）— `chars` と同じ:

- 入れる時に確定させる。`auto` / `imported` の行は投入時の `person` がそのまま `auto_person`。
  人が足した行（`addKao` の既定 `fixed`）は `NULL`
- **`updateKao` は `auto_*` を書き換えない。** 人が何度直しても最初の値が残る
- 矩形は `COALESCE(auto_x1, x1)` で**最初の移動の時だけ**控える（`autoBoxKeep()` を
  `chars` と共有している。番人の列が `auto_text` か `auto_person` かだけの差）
- **却下（`rejected`）でも機械の値は残す。** 草名・影字をハードネガティブとして残す設計なので、
  「モデルが誰の花押だと言って、人が違うと判定したか」まで揃っていないと対にならない

**埋め戻し。** `chars` と同じスクリプトが両方を見る。**規則も、実行できる時機
（履歴が揃っているうち）も同じ**なので、分けると「片方だけ流した」が起きて後から気付けない:

```sh
node scripts/backfill_machine_origin.mjs --local --dry-run   # 文字と花押の両方
node scripts/backfill_machine_origin.mjs --remote
```

花押はその注記への **最初の** `kao.edit` / `kao.reject` の `before_json` を見る。
**却下も「人が初めて触った」記録**なので、拾わないとハードネガティブから対が抜け落ちる。

**出口。** `/api/v1/projects/{id}/export` が花押に `ap`（モデルの人物名）/ `ab`（モデルの矩形）を
付けて返す。対を持たない行では**キーごと落とす**のも `chars` と同じ。CLI は `kao_pairs.jsonl`
に対だけを抜いて書き（`person_changed` / `box_moved` / `rejected` の旗つき）、
`PUT /canvases/{id}/annotations` は `ap` を受け取る。
文字と花押でファイルを分けてあるのは、**列が違って 1 本の JSONL に混ぜられない**から。

**単発追加 (`POST /canvases/{id}/kaos`) も同じ拡張を持つ**（`provenance` / `detScore` /
`note` / `autoPerson` / `autoB` / `machine`）。`chars` の節に書いたのと同じ理由・同じ制約
（取り消しの復元だけで使う。id は新規採番）。

### `projects.object_label` 等 — kaos 層の呼び名 (migrations/0015)

`projects` に 4 列足してある。**どれも NULL が既定（未設定）**で、未設定の間は
画面のコードに直書きされた花押専用の文言をそのまま出す。

| 列 | 意味 | 型 |
|---|---|---|
| `object_label` | 対象の呼び名（既定「対象」/ "object"。0039 で既存の花押プロジェクトは「花押」に固定） | `{"ja":"...","en":"..."}` の JSON か NULL |
| `person_label` | `kaos.person`（属性欄）の見出し（既定「メモ」。花押プロジェクトは「人物（差出人）」） | 同上 |
| `person_placeholder` | 属性欄のプレースホルダ | 同上 |
| `reject_reasons` | 却下理由の選択肢（既定は「対象ではない・その他」。花押プロジェクトは草名・影字・その他） | `[{"ja":...,"en":...}, ...]` の JSON か NULL |

**`ja` は必須、`en` は省略可。** 英語が空なら、英語ロケールでも日本語がそのまま出る
（`web/src/domain/vocabulary.ts` の `localize()`）。値ごとの複製はしない
（未入力かどうかが分からなくなるため）。

**なぜ「既定値の文字列」を列に入れておかない（0014 の `facets` とは違う流儀）か。**
英語は使う場所ごとに文法が違う（"Draw kaō box" は無冠詞・小文字、"Kaō boxes" は
文頭で大文字、"This is not a kaō" は不定冠詞付き）。1 つの既定値をどこに埋めても
全箇所が元の文言とバイト単位で一致することは作れない。そこで NULL を
「未設定」の目印にし、未設定の間はコード中の元の文言を**一切変更せず**そのまま出す、
設定されていれば汎用テンプレート（`「${obj}」の枠を描く` 等）に切り替える、という
二択にしてある。既存の花押プロジェクトが migrations/0015 適用後も見た目 1 バイトも
変わらないのはこの設計のため。

### `projects.layers` / `region_classes` / `detectors` — タスクの定義 (migrations/0016)

0015 は「花押という **1 つの対象**の呼び名を差し替える」ところまでだった。0016 で
**プロジェクトが自分のタスクそのものを決める**ようになった。`projects` にさらに 3 列。
**どれも NULL が既定（未設定）。**

| 列 | 意味 | 型 |
|---|---|---|
| `layers` | 使う層。文字の層／領域の層 | `{"chars":true,"regions":true}` の JSON か NULL |
| `region_classes` | 領域の層のクラス一覧（CVAT のラベル定義に相当） | `[{"id","name":{"ja","en"},"color","key","reasons"}]` の JSON か NULL |
| `detectors` | ブラウザ内検出に使うモデル | `{"char":"komonjo","region":"face"}` の JSON か NULL |

NULL の間は「両方の層 / 単一クラス / ブラウザ任せの検出器」= 0016 より前とまったく同じ
経路を通る（`web/src/domain/task.ts` の `resolveTask()` が NULL を見分けて分岐する）。
本番の花押プロジェクト（123 史料・393 コマ・花押 419 件）の見た目・操作・書き出しは
適用前後で変わらない。

`layers` の両方 false は**受け口で 400**、読み戻しでも NULL に倒す。注記の付けようが
無いプロジェクトは、画面上「何もできない箱」になるため。

`detectors` の値が実装に登録されていない id なら**受け口で 400** にする。黙って受け取ると、
エディタを開いた人には選択が勝手に既定へ戻ったように見え、設定したはずのモデルが
使われない理由が分からない。

**プロジェクトの指定は、ブラウザに覚えさせた選択より強い。** 「探すもの」の選択は
`localStorage` にも残るが、次にそのプロジェクトを開くとプロジェクトの指定が再び勝つ。
逆にしてしまうと、顔のプロジェクトを花押モデルで検出する事故を防げない
（docs/TODO.md F 節に経緯がある）。

#### 領域のクラスをどこに持つか — `kaos.person` を使う

**クラス表は作らない。結合テーブルも作らない。** 領域の行は既に自由文字列のラベル欄
`kaos.person` を持っている。`region_classes[].id` が**その値そのもの**である、という
約束だけを置く。

| | 新しいテーブルを作る案 | **`kaos.person` を使う（採用）** |
|---|---|---|
| 既存の顔データ（`person = "face"`） | 移行 SQL が必要 | `id: "face"` を定義するだけで分類済みになる |
| 書き込み行数（D1 無料枠は 1 日 10 万行） | 領域 1 件ごとに結合行 + 索引 | 増えない（既存の列を読むだけ） |
| クラス名の変更 | 行を書き換えずに済む | `id` を変えると既存行が孤立する（画面は注意書きを出して値を残す） |
| 1 行にクラスと個体名の両方 | できる | **できない**（1 列を分類と識別で共有できない） |

**代償は最後の行。** 複数クラスのプロジェクトでは `person` を「誰の花押か」に使えない。
花押のように 1 クラス + 個体名が要るタスクはクラスを定義せず、0015 の語彙だけを使う
（= 今日までの形）。両方が同時に要るタスクが出てきたら `kaos.klass` 列を足す —
手順は docs/TODO.md に書いてある。**今それを足さないのは、要る場面がまだ無いのに
1 プロジェクトしかない本番へ列を増やすほうが高いから。**

クラス一覧に無い値が `person` に入っている領域は**捨てない**。画面は注意書きを出したうえで
自由入力欄も見せ、YOLO 書き出しは class 1 に寄せて件数を報告する。落とすと学習データから
静かに消えて、なぜ件数が合わないのか分からなくなる。

#### 0016 を本番に適用する書き込み行数 — 実測 6 行

推測ではなく `getPlatformProxy()` の D1 バインディングで `meta.rows_written` を実測した
（~/git/CLAUDE.md の D1 の節の作法）。

| 操作 | rows_written |
|---|---|
| `ALTER TABLE projects ADD COLUMN layers TEXT` | 1 |
| `ALTER TABLE projects ADD COLUMN region_classes TEXT` | 1 |
| `ALTER TABLE projects ADD COLUMN detectors TEXT` | 1 |
| D1 が `d1_migrations` に適用済みを 1 行記録する | 3（本体 + `name` の UNIQUE 索引 + `sqlite_sequence`） |
| **合計** | **6** |

**表の行数には依存しない。** 1,000 行の表に `ADD COLUMN` しても 1 行のままであることを
実測で確かめた（SQLite の `ADD COLUMN` はスキーマだけを書き換え、既存行を触らない）。
本番の `projects` は 1 行なので、123 史料・393 コマ・419 花押があっても 6 行で終わる。
D1 無料枠の 1 日 10 万行に対して無視できる。

### `projects.fields` — 項目の定義 (migrations/0018)

史料ごと・画像ごと・1 字ごとに入れる項目を、プロジェクトが決める。設計と経緯は
[FIELD_DEFINITIONS.md](FIELD_DEFINITIONS.md)。形の規則は `web/src/domain/fields.ts` だけ。

```json
{"source":[{"label":"史料群名"}],
 "canvas":[{"label":"文書名","required":true}],
 "char":[{"label":"区分","type":"choice","options":["単漢字","熟語"],"default":"単漢字"}]}
```

- **値はこの列に持たない。** 史料・画像の値は `sources.metadata` / `canvases.metadata` (0013) に入る。
  定義の `label` と資料情報の項目名が同じなら、それがその項目の値。定義を足しても消しても、
  入っている値は 1 行も書き換わらない
- その代わり、**値が入った後で `label` を変えると結び付かなくなる**。設定画面は、値のある項目の
  項目名を変えさせない。画面の名前は `name`（ja / en）で変える
- `default` は行に書き込まない。表示と書き出しで補う（書き込み行数を増やさないため）
- 1 字の値の入れ物は `chars.attrs`（0021、次の節）
- NULL = 未設定 = 0018 より前と同じ画面。項目 0 個を保存したときも NULL に寄せる

**本番に適用する書き込み行数: 列を足すだけなので既存行は書き換えない**（0016 と同じ）。

### `chars.attrs` — 1 字ごとの項目の値 (migrations/0021)

定義 (`projects.fields.char`) に沿った区分・語彙・代表フラグ・備考などの値。
`{"区分":"熟語","語彙":"御下文","代表フラグ":"1"}` の形（項目名 → 文字列の JSON）。

- **NULL = 何も入っていない。** 空の値と、定義の `default` と同じ値は入れない（既定値は画面で薄く出すだけ）。
  はい・いいえの項目は `"1"` か、項目ごと無い
- **索引は張らない。** D1 は索引の分も書き込み行数に数えるため。この中の項目では絞り込めない
- 定義に無い項目名も、入っていれば消さずに持つ（定義を消しても値を失わない）
- 検証は `web/src/domain/charAttrs.ts` が唯一の規則（50 項目・項目名 100 字・値 2000 字まで）
- **`provenance` は動かさない。** 区分を付けても読みを確かめたことにはならず、`fixed` は再学習の正例の印。
  `updated_by` / `updated_at` だけ進める。コマの承認も外さない（`revision` だけ進める）
- 履歴は `activity` の `char.attrs`（字ごとに 1 件、`before`/`after` の `a` に値の全体）
- 控え（`canvas_snapshots`）の字の配列の末尾（15 番目）に入る。古い控えは無い扱い（NULL）で戻る
- 書き出し・一括投入の字の行では `attrs` というキー（何も無い字は落とす）

### `canvas_tombstones` — コマの削除の記録 (migrations/0027)

`canvases` の行が消えると、トリガ（`AFTER DELETE`）が `(canvas_id, project_id, deleted_at)` を書く。
コマ・史料・プロジェクトのどの削除でも残る（プロジェクトの削除では、アプリが後で消す）。
`deleted_at` は `canvases.updated_at` と同じ形（ISO 8601、UTC、ミリ秒）で、文字列のまま比べられる。
`/export-profiles/{id}/pages` が「消えたコマ」を返すためだけに使う。索引 `canvases(project_id, updated_at, id)` も同時に足した。

### `kaos.attrs` と `projects.export_profiles` (migrations/0026)

- **`kaos.attrs`** — 領域ごとの項目の値。`chars.attrs` と同じ持ち方・同じ規則（定義は `projects.fields.region`。
  `fields` の JSON に段 `region` を足すだけで、`fields` の列は増えない）。履歴は `kao.attrs`。
  控えの領域の配列の末尾（15 番目）に入る。書き出しの領域の行では `attrs` というキー（何も無い領域は落とす）。
  保存は `PATCH /api/v1/canvases/{id}/kaos`。
- **`projects.export_profiles`** — 書き出しの形式の配列の JSON（形は `web/src/domain/exportProfile.ts` が唯一の規則）。
  NULL = 形式なし。設計は `docs/FIELD_DEFINITIONS.md` §7、例は `docs/examples/export-profiles/`。
- どちらも列を足すだけで、既存の行は書き換えない。特定のプロジェクトに形式を自動で入れる migration は無い。
- **再推論の注意:** `replaceMachineChars` は `fixed` / `rejected` 以外の字を消すので、
  人が確かめていない字に付けた項目は再推論で失われる。直前の控えには残るので、取り消せば戻る
- 書き込みは 1 文にまとめ、値が変わる字だけを更新する（D1 の書き込み行数のため）

**本番に適用する書き込み行数: 列を足すだけなので既存行は書き換えない。**

### インデックスの意図

```sql
CREATE INDEX idx_chars_canvas      ON chars(canvas_id, reading_order); -- エディタ
CREATE INDEX idx_chars_text        ON chars(project_id, text);         -- ★文字形検索
CREATE INDEX idx_chars_provenance  ON chars(project_id, provenance);   -- 学習データ抽出
CREATE INDEX idx_kaos_person       ON kaos(project_id, person);        -- ★人物別花押一覧
CREATE INDEX idx_kaos_provenance   ON kaos(project_id, provenance);    -- ハードネガティブ
CREATE INDEX idx_chars_corrected   ON chars(project_id, text)          -- ★誤りの対だけを抜く
  WHERE auto_text IS NOT NULL AND auto_text <> text;
CREATE INDEX idx_kaos_corrected    ON kaos(project_id, person)         -- ★人物名を取り違えた対
  WHERE auto_person IS NOT NULL AND auto_person <> person;
```

★ の 2 本が、Firestore では書けなかった問い合わせ。

`idx_kaos_corrected` は「モデルが人を取り違えた花押」だけを載せる部分インデックス。
もう一方の誤り = 草名・影字の却下は `person` が変わらないのでここには載らず、
既存の `idx_kaos_provenance` で引く。**この 2 本で「人物名の取り違え」と
「そもそも花押ではない」の両方が 1 本ずつのインデックスで引ける**、というのが狙い。

### 検索（`/projects/{id}/search`）

引き方は 3 つ。入力の長さとタブで振り分ける（画面も API も同じ約束）。

| 入力 | 何を返すか | どう引くか |
|---|---|---|
| なし | 字種の一覧（出現数順） | `GROUP BY text` |
| 1 文字 | その字の**字形**をプロジェクト全体から | `idx_chars_text` 1 本 |
| 2 文字以上 | **語句**が出るコマと前後の文脈 | 候補コマを SQL で絞り、照合は JS |
| 花押タブ | 人物の一覧 / その人物の花押 | `idx_kaos_person` |

語句検索だけ素直な SQL にならない。`chars` は 1 行 1 文字なので「並び」を跨ぐ照合が
要るためで、読み順の自己結合（`c2.reading_order = c1.reading_order + 1`）で書くと
**読み順に欠番が出た時（文字を消した後など）に静かに取りこぼす**。そこで

1. SQL: 語を構成する字を含むコマを `text IN (...)` で絞る（`idx_chars_text` が効く）
2. JS: そのコマの文字を読み順に連結し、`domain/phrase.ts` で照合する

の 2 段にしてある。読み順は「並び」としてしか使わないので欠番に強い。上限は
候補 60 コマ・4 万行（`d1.ts` の定数）。コーパスが桁で増えて足りなくなったら、
`canvases` に本文を非正規化して FTS5 を張るのが次の手。

**既定では `rejected` を返さない。** 人が「これは違う」と判定したものを字形一覧に
混ぜると使いものにならないため。`provenance=verified` で「人が確認したもの (fixed)」
だけに絞れる。並び順も `fixed` が先（`ORDER BY provenance DESC` は辞書順で
`rejected` が先頭に来てしまうので使わない）。

### `canvases.status` — 申告と承認を分ける

```
untouched → in_progress → needs_review → approved
```

`needs_review` は editor による「見てください」の**申告**で、`approved` は
reviewer / owner による**承認**。両者を分けているのは Scripto (Omeka S) と同じ理由で、
**「自分で立てた旗」と「他人が確認した旗」を区別できないと、書き出しの選別基準に
使えない**ため。旧 `done` は誰でも立てられたので、その役に立たなかった。

承認者は `reviewed_by` / `reviewed_at` に残る。`status` が `approved` から外れる時は
必ず NULL に戻す (`setCanvasStatus` / `setCanvasReview` の両方でそうしている) —
誰も見ていない状態に承認者名だけ残ると、`export?approved=1` が信用できなくなる。

遷移の規則は `web/src/domain/review.ts` の純関数にあり、`review.test.ts` が
全 (段階 × 段階 × 権限) の組み合わせを検査している。詳しくは docs/COLLABORATION.md §2。

### `activity` — 監査ログではなく教師データ

誰がどの文字をどう直したかを追記のみで記録する。UPDATE / DELETE はしない。
後付けが効かないので初版から記録している。

`before_json` / `after_json` に前後の値が入るので、**bbox 付きの差分表示**ができる
(`web/src/components/HistoryPanel.tsx`)。翻刻テキストを単位にするシステムでは
行単位の文字列 diff しか出せないが、文字単位で持っているので
「この字がこう直った」を画像の切り出しで並べられる。

ただし**教師データの核心をここに置いたままにはしない**。`activity` は刈り込みの仕組みが
無く無制限に増えるので、いずれ「重いから古い履歴を消そう」となる。モデルの出力と正解の対は
`chars.auto_text` / `auto_x1..auto_y2` に移してある（上記）。ここに残るのは「誰がいつ」の
文脈であって、失っても学習データは壊れない、という状態を保つこと。

追記のみなので `id` の降順がそのまま時系列の逆順になる。読み出しはこの性質を使った
カーソルページング (`listActivityPage`)。承認・差し戻し・申告は
`canvas.approve` / `canvas.unapprove` / `canvas.submit` と種類を分けて残す。
すべて `canvas.status` に潰すと、貢献集計が「レビューした人」を数えられない。

### `canvas_views` — 見たが、直さなかった

`activity` に残るのは変更だけなので、「見て、直す所が無かった」と「開いていない」が区別できなかった。
コマと人の組ごとに 1 行だけ持つ (初めて見た時刻・最後に見た時刻・回数。0041)。`activity` に混ぜないのは、
貢献集計・「最近の作業」・通知がどれも `activity` を数えているため。
記録を始める前の閲覧は残っていないので、行が無いことは「見ていない」の証明にはならない。

## 認可

Firestore 版では `firestore.rules` に書いていたものを、サーバ側 (`web/src/auth/index.ts`
と `web/src/lib/api.ts`) に移した。

- `owner` … 何でも。プロジェクト削除・権限の付け替え
- `reviewer` … `editor` の全部 + コマの承認・差し戻し
- `editor` … 注記の作成・修正・削除、コマの登録。「確認を依頼」の申告まで
- `viewer` … 閲覧のみ
- `visibility = 'public'` のプロジェクトは未ログインでも閲覧できる
- `users.is_admin = 1`（管理者）は、メンバーでないプロジェクトも**閲覧だけ**できる。
  書き込みには通常どおり役割が要る（`satisfiesRole()` の第 4 引数。`migrations/0012_admin.sql`）。
  全件一覧は `listAllProjects()`。付け外しは `scripts/setup/set-admin.zsh`

順位は `viewer < editor < reviewer < owner`（`RANK`）。判定は
**`web/src/domain/access.ts` の `satisfiesRole()` が唯一の規則**で、画面
（`auth/index.ts`）と API（`lib/api.ts`）の両方がここを呼ぶ。権限を増やす時は
ここと `cli/kuzushiji_studio/schema.py` を直す。

> 以前は画面と API が別々に判定を書いており、**ずれていた**。API 側は
> 「公開なら未ログインでも viewer 相当」を見ていたが、画面側は `role === null` で
> 一律 404 にしていたため、**`visibility = 'public'` が実際には効いていなかった**
> （URL を渡しても相手に見えない）。同じ規則を 2 箇所に書かないこと。

**見えないものは 404 で返す。** 他人のプロジェクト ID を突いた時に 403 を返すと
「その ID は存在する」ことが漏れるので、存在しない ID と区別がつかないようにしている。

### 招待

サーバがあるので単純になった。`project_invites` にメールアドレスで積んでおき、
その人が次に Google ログインした時点でコールバックが `claimInvites()` を呼んで
メンバーに変える。Firestore 版では「招待された本人はまだプロジェクトを読めない」ため、
読まずに書く操作の整合性をルールで検証する必要があった。

## API と資格情報

**口は 1 つ、資格情報は 2 通り。**

| 資格情報 | 用途 |
|---|---|
| セッション Cookie (HMAC 署名) | ブラウザのエディタ |
| API キー (`Authorization: Bearer`) | CLI・他システムからの一括登録 |

どちらも同じ `/api/v1` ルートを通る。画面と CLI が同じコードを叩くので、片方でしか
通らない道ができにくい。キー自体に権限は持たせず、キーの持ち主の
プロジェクト権限がそのまま効く。

## `canvas_texts` — 翻刻テキスト層（char 層と並置する）

コマ 1 枚の翻刻本文。**`chars` を置き換えるものではなく、その横に足した層**で、
みんなで翻刻の中核（翻刻エディタ）が「コマ 1 枚の翻刻テキスト」を単位にしているため
単位ごと足してある（docs/COLLABORATION.md §4）。

| 列 | 意味 |
|---|---|
| `canvas_id` | 主キー。**1 コマ 1 行**（版を積むテーブルにはしない） |
| `body` | 本文 |
| `revision` | 保存のたびに +1。**上書き事故を止めるための版**で `canvases.revision` とは別 |
| `origin` | `generated`（chars から組んだ下書き）/ `manual`（人が書いた） |
| `char_revision` | 下書きを組んだ時点の `canvases.revision`。ずれの**判定にだけ**使う |

**いまは char 層（`chars`）が正で、テキスト層はそこから生成できる派生物。**
char → text の生成（読み順に連結）はあるが、**text → char の書き戻しは無い**。
双方向に同期させると片方を直したときにもう片方が壊れるため。

本文は「コマ全体で 1 個の値」なので、注記のような後勝ちにすると他人が書いた段落が
まるごと消える。`PUT` に `revision` を渡すと、その間に他の人が保存していれば 409 で止まる
（条件は SQL の `ON CONFLICT ... WHERE` に入れてあり、読んでから書くまでの隙間が無い）。

履歴は `activity` に `text.edit` として前後の本文ごと残る。文字単位の差分は取れないが、
巻き戻せることを優先している。

**どちらの層を正とするかはまだ決めていない。** 論点・選択肢・推奨は
[TEXT_LAYER.md](TEXT_LAYER.md)。行構造（`line_no`）と記法（ルビ・踊り字・割書・虫損）も
未決なので、`chars` には一切手を入れていない。
