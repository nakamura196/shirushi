# インポート形式

CLI (`cli/`) が読める入力形式。**画像は保存しないので、画像 URL は必ず必要**。

IIIF マニフェストから一括検出・取り込み・確認までを通しで行う手順は
[BULK_IMPORT.md](BULK_IMPORT.md)（英語）にある。

共通の前提:

- 座標は **原寸ピクセルの整数** `[x1, y1, x2, y2]`（COCO の `[x, y, w, h]` は自動変換）
- `width` / `height` は**必須**。座標の基準になるため。入力に無い場合は `--probe` を付けると
  画像を取得して測る（Pillow が必要）
- コマは史料の中で画像 URL（または IIIF canvas id）によって同一と判定されるので、
  **同じファイルを二度流しても重複しない**
- 投入した注記は `st: "imported"` になり、ブラウザ推論 (`"auto"`)・人手修正 (`"fixed"`)・
  却下 (`"rejected"`) と区別される

## 既定の動作: 人手の修正は消さない

再インポート時、**`fixed` / `rejected` の注記は残したまま**、機械由来のものだけを差し替える。
校訂結果を上書きで失わないための既定。

保持はサーバ側 (`bulkInsertAnnotations`) で行われるので、CLI にフラグは無い。
丸ごと置き換えたい場合は、画面から該当のコマを削除してから投入する。

---

## 1. `jsonl`（ネイティブ形式・推奨）

1 行 1 コマ。`export` の出力と同じ形なので往復できる。

```json
{"image_url":"https://example.ac.jp/img/001.jpg","label":"1オモテ","width":4000,"height":3000,"chars":[{"b":[120,240,180,300],"t":"花","s":0.93,"o":0}],"kaos":[{"b":[800,2400,980,2700],"p":"足利義満","s":0.81}]}
```

| キー | 必須 | 説明 |
|---|---|---|
| `image_url` | ✓ | 原寸画像の URL |
| `width` / `height` | ✓ | 原寸ピクセル（`--probe` で補える） |
| `label` | | コマ名。省略時は連番 |
| `order` | | 史料内の並び順 |
| `iiif_canvas_id` | | あればこちらが ID の鍵になる |
| `sha256` | | 画像ハッシュ（差し替え検知用） |
| `chars[]` | | `b` 必須。`t`=読み, `s`=スコア, `o`=読み順, `attrs`=1 字ごとの項目 `{項目名: 値}`（省略可。書き出しと同じ形） |
| `kaos[]` | | `b` 必須。`p`=人物名, `nt`=備考, `st`=出所, `m`=機械の意見 `{verdict, conf, reason, by, at}`（verdict は accept・reject・uncertain。判定ではなく材料。`st` は動かさない） |

`chars` の `o` が全て 0（＝読み順が入っていない）場合、右列→左列・列内 上→下 で自動採番する。

**`kaos[].p` は人物名に限らない。** 列の実体はチェック無しの自由文字列で、プロジェクト内で
一貫していれば何を入れてもよい。**プロジェクトの使い方で意味が変わる**（migrations/0016）:

| プロジェクトの設定 | `p` の意味 | 例 |
|---|---|---|
| 領域の種類（クラス）を設定していない | **属性**（花押なら人物名） | `"足利義満"` |
| 領域の種類を設定している | **種類（クラス）そのもの** | `"face"` / `"seal"` |

後者では、プロジェクトの種類一覧の `id` と**同じ値**を `p` に入れる。逆に言えば、
すでに投入したデータの `p` の値をそのまま `id` にすれば、**移行の SQL を書かずに
既存の行が種類付きになる**（顔検出で投入済みの `p: "face"` に対して `id: "face"` の
種類を作るだけ）。

**種類一覧に無い値が入っていても取り込みは通る。** 画面は「設定に無い種類です」と
出したうえで値を見せ、YOLO 書き出しは class 1 に寄せて件数を報告する。**黙って捨てない** —
落とすと学習データから静かに消えて、なぜ件数が合わないのか分からなくなるため。

**種類を設定したプロジェクトでは、`p` を個体識別（誰の花押か）には使えない。**
1 つの欄を分類と識別で共有できないため。1 種類 + 人物名が要るタスクは種類を設定せず、
呼び名だけを書き換えて使う（`docs/DATA_MODEL.md`「領域のクラスをどこに持つか」）。

画面側の呼び名・属性欄の見出し・却下理由は 0015 の設定から、使う層・種類・検出器は
0016 の設定から変えられる（[docs/USAGE.md](USAGE.md) §4.1）。実際に NDL の画像で
顔検出データを投入した記録は
[docs/usability/2026-09-face-dataset.md](usability/2026-09-face-dataset.md)。

```sh
export SHIRYO_STUDIO_URL=https://shiryo-studio.example.workers.dev
SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" \
  shiryo-studio import data.jsonl --project <id> --title "某家文書 第1函2号6番"
```

## 2. `coco`

CVAT / labelme などからの COCO 書き出し。

- 画像 URL は `images[].coco_url` を見る。無ければ `--url-template` で組み立てる
- カテゴリ名に `花押` または `kao` を含むものは花押、それ以外は文字として扱う
- 読みは `annotations[].attributes.text`、人物名は `attributes.person` を見る

```sh
shiryo-studio import annotations.json --format coco \
  --url-template 'https://example.ac.jp/img/{file_name}' \
  --project <id> --title "某家文書"
```

単一クラス検出のカテゴリ名（`char` / `character` / `文字` / `1`）は読みではないので落とす。

## 3. `curation`（IIIF Curation）

`kanazawa/kao/export_curation.py` が出す形。member の `@id` が
`{canvas}#xywh=x,y,w,h` になっているものを canvas 単位に畳んで花押として取り込む。

判定済みなら反映する:

| metadata の `verdict` | 取り込み |
|---|---|
| `kao` / `花押` / `ok` | `st: "fixed"`（正例） |
| `not_kao` / `非花押` / `ng` | `st: "rejected"` + 理由（**ハードネガティブ**） |
| それ以外・未判定 | `st: "imported"` |

`not_kao` を削除せず `rejected` として取り込むのが要点。草名・影字のような系統的な誤検出は、
記録しておかないと検出器を鍛え直せない。

```sh
shiryo-studio import curation.json --format curation \
  --probe --project <id> --title "某家文書 花押"
```

IIIF Curation は寸法を持たないので `--probe` が要る。

---

## 4. 書誌メタデータ（資料情報）

史料・コマに**元のデータベースの情報**（請求番号・年代・差出・宛所・元のページへのリンクなど）を
付ける。修正作業の画面で「資料情報」として見られる。注記の取り込みとは別の口で、
**登録済みの史料・コマに後から足す**（新しいコマは作らない）。

**項目名は決め打ちしない。** プロジェクトごとに好きな名前で入れてよい。
形は IIIF Presentation の `metadata` と同じ「項目名と値の組の並び」と、リンクの並び。

### 4.1 IIIF マニフェストがある場合（金沢文庫など）

マニフェストの書誌をそのまま入れる。表を作る必要はない。

| マニフェストの項目 | 入る先 |
|---|---|
| `metadata`、`requiredStatement`（v2 は `attribution`） | 史料の組 |
| `homepage`（v2 は `related`）、`seeAlso`、`rights`（v2 は `license`） | 史料のリンク |
| 各キャンバスの同じ項目 | **iiif canvas id が一致する**コマ |

画面から IIIF マニフェストで登録した史料は、**登録と同時に自動で入る**。
CLI で登録した史料や、登録済みの史料に入れ直すときは:

```sh
shiryo-studio metadata --source <史料id> --iiif                        # 登録元のマニフェストを読む
shiryo-studio metadata --source <史料id> --iiif --manifest <URL>       # 登録元が空ならこちら
```

### 4.2 表（CSV）から入れる場合

1 行目が見出し。書き込み先の列を 1 つと、入れたい項目の列を並べる。

```csv
iiif_canvas_id,紙番号,年代,link:元のデータベース
https://example.ac.jp/iiif/doc1/canvas/1,1,元弘三年,https://example.ac.jp/db/doc1/1
```

| 列 | 意味 |
|---|---|
| `source_id` / `source_title` | 史料に入れる |
| `canvas_id` / `iiif_canvas_id` / `image_url` | コマに入れる |
| `link:名前` | 値を URL として、その名前のリンクにする |
| それ以外 | 「列名 = 項目名」の組 |

- 書き込み先の列は **1 行につきどれか 1 つだけ**埋める（史料の行とコマの行を 1 つの表に混ぜてよい）
- **空のセルは無視する**（既存の値を消さない）
- 同じ列名を繰り返すと、同じ項目名の組が複数入る（「作者」が 2 人など）
- Excel の「CSV UTF-8」で保存したもの（先頭に BOM 付き）も読める

```sh
shiryo-studio metadata --project <id> --file meta.csv --dry-run   # 送る内容を確かめる
shiryo-studio metadata --project <id> --file meta.csv
```

JSONL（1 行 1 件）でもよい。キーは snake_case でも camelCase でもよい:

```json
{"source_title":"某家文書 第1函2号","metadata":[{"label":"請求番号","value":"A-12"}],"links":[{"label":"元のデータベース","url":"https://example.ac.jp/db/A-12"}]}
```

### 4.3 共通の規則

- **既定は merge**: 送った項目名だけ差し替え、送っていない項目は残す。IIIF から入れた後に
  表で項目を足しても消えない。値を空文字にして送るとその項目を消す（CSV の空セルは送らない）
- `--mode replace` で丸ごと置き換え
- リンクは URL で同一視する（同じ URL を送ると名前だけ変わる）
- リンクは http(s) のみ。上限は 1 件あたり 組 100 / リンク 20 / 値 5,000 文字
- 見つからない書き込み先は飛ばして報告する（全体は止めない）
- **値が変わらない件はサーバが書き込まない。** 同じファイルを何度流しても D1 の書き込み行数を使わない
- 中身は 1 件につき 1 列の JSON
- **史料の項目は、一覧の絞り込みに使える。** プロジェクトの設定（史料一覧の上、owner のみ）で
  どの項目名を使うか選ぶと、その順に絞り込み欄が出る。値は `sources.metadata` を読むだけなので、
  絞り込み用のデータを別に作る必要はない。コマの項目は表示専用

API は `POST /api/v1/projects/{id}/metadata`、`GET/PUT /api/v1/sources/{id}/metadata`、
`GET/PUT /api/v1/canvases/{id}/metadata`、`POST /api/v1/sources/{id}/metadata/iiif`（詳細は `/api-docs`）。

---

## 新しい形式を足す

`cli/kuzushiji_studio/formats.py` に `read_*` を 1 つ書いて `READERS` に登録する。
戻り値は `list[CanvasInput]`。座標の変換とスコアの正規化はそこで済ませる。

---

## 書き出し（学習データ）

インポートの逆。校訂結果を次のモデルの教師データとして出す。

```sh
shiryo-studio export --project <id> --out ./dataset
```

| 出力 | 内容 |
|---|---|
| `annotations.jsonl` | ネイティブ形式（そのまま再インポートできる） |
| `yolo/labels/*.txt` | YOLO 形式。class 0 は常に文字。**領域はプロジェクトの種類一覧の並び順で 1..N**（migrations/0016）。種類を設定していないプロジェクトでは領域は全部 class 1 で、クラス名は `objectLabel`（未設定なら `kao`）から作る — 0016 より前の書き出しと同じ。ASCII 以外は `_` に均し、名前が衝突したら種類の `id`、さらに連番へ退避する（同じ名前が 2 つ並ぶと学習側がクラスを取り違えるため）。種類一覧に無い値の領域は class 1 に寄せ、件数を `export` の最後に警告として出す |
| `yolo/images.txt` | `canvasId <TAB> 画像URL`。画像は保存していないのでここから取る |
| `yolo/negatives.jsonl` | **却下された物体領域**（理由付き）。ハードネガティブ |

既定は `st` が `fixed` / `rejected` のもの（＝人手で検証済み）だけを出す。
`--all` を付けると未検証の `auto` / `imported` も含む。

---

## 文字形検索（CLI から）

SQL に戻したことで引けるようになった問い合わせ。

```sh
shiryo-studio search --project <id>            # 字種一覧（出現数順）
shiryo-studio search --project <id> --text 花  # その字の全字形
```
