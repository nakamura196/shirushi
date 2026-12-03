# Shirushi

[English](README.md)（正本は英語版です）

Shirushi（しるし）は、史料画像に注記を付け、校訂するための Web アプリです。
画像の URL（または IIIF マニフェスト）を登録すると、**ブラウザ内の AI が領域を提案し**、
人が確かめて直し、承認したものだけを学習データとして書き出せます。

**対象は決め打ちしません。** 何を探して何を記録するかは**プロジェクトごとの設定**で決めます。
文字（読みと読み順が付く）・花押・顔・印章・図像は、その設定で作ったタスクの例にすぎません。
道具そのものは「検出器が出した矩形が本当にそのクラスの実例か」を人が確かめる場所で、
その形は対象が変わっても同じです。

- **画像は保存しない** — 登録するのは URL・寸法・ハッシュ・サムネイルだけ
- **推論はブラウザ内で完結** — 画像が外部のサーバに送られない
- **「違う」も残す** — 却下は削除ではなく、理由付きのハードネガティブとして残る
- **機械の元の値を残す** — 「機械はこう言い、人はこう直した」の対が教師データになる
- **タスクはプロジェクトが決める** — 使う層・クラスの一覧・却下理由・検出器をプロジェクトごとに設定する
- **日英の画面・ダークモード対応**
- **画面と CLI が同じ API を通る** — 一括登録は REST + API キー

本番は https://shirushi.ldas.jp で動いています。

## 文書

| 文書 | 読むとき |
|---|---|
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | 自分の Cloudflare に配備する（設定・秘密情報・データベース・配備・管理）。英語 |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | 手元で動かして、コードを直す。英語 |
| [docs/GUIDE.md](docs/GUIDE.md) | 使い方の要約（プロジェクト・画像・検出・レビュー・書き出し・CLI）。英語 |
| [docs/USAGE.md](docs/USAGE.md) | 詳しい使い方 |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | データ構造と認可の契約 |
| [docs/IMPORT_FORMAT.md](docs/IMPORT_FORMAT.md) | CLI の入出力形式 |

## 構成

```
web/               Vite + React の画面と、画面・API で共有するドメイン・保存・API の処理。
                   以前の Next.js 版も残っている（配備はしていない）
workers/api/       Cloudflare Worker（Hono）。/api/* と、ビルドした画面（Workers Assets）を配る
workers/img-proxy/ 画像の CORS プロキシ（任意。Cloudflare Worker）
cli/               一括登録・書き出し・検索の CLI（Python）
web/migrations/    データベースの定義（SQLite / libSQL）。番号順に流す
```

- **配信:** Cloudflare の Worker 1 つ。画面の読み込みは静的ファイルとして返り、Worker は動かない。
  コードが動くのは `/api/*` だけなので、小さな配備なら Cloudflare の無料プランに収まる
- **データベース:** [Turso](https://turso.tech)（libSQL）。`TURSO_DATABASE_URL` が無いときは Cloudflare D1 も使える
- **ログイン:** Google OAuth。任意で、Firebase Authentication によるメールのログインリンク
- **推論:** onnxruntime-web で ONNX のモデルを Web Worker で動かす。重みは実行時に Hugging Face から取る

### 名前と識別子

表示名は "Shirushi"（2026-11-16 に「注記スタジオ」/ "Anno Studio" から改めた）。
パッケージ名・環境変数の接頭辞（`SHIRYO_`）・Worker 名・データベース名は `shiryo-studio` のまま。
表示名は環境変数で差し替えられるので、別の機関で配備した人は自分の名前で名乗れる
（[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)）。

## 設計の要点

### 「違う」も残す

`provenance` が注記の出所を持つ。

| 値 | 意味 | 再学習での使い道 |
|---|---|---|
| `auto` | ブラウザ推論（未検証） | — |
| `imported` | CLI/API 投入（未検証） | — |
| `fixed` | **人が確認・修正した** | 正例 |
| `rejected` | **人が「これは違う」と判定した** | **ハードネガティブ** |

誤検出には系統性がある。花押なら草名（自筆草書署名）と影字（紙背からの裏写り）が主因で、
顔検出なら人形・面・獣面などが繰り返し拾われる。これらを削除せず理由付きで残すことで、検出器がそこを学べる。

再推論・再インポートでも `fixed` / `rejected` はサーバ側で保持される。校訂結果を消さないため。

### 文字形の横断検索

`chars(project_id, text)` のインデックス 1 本で「この字の全字形」が引ける。

```
GET /api/v1/projects/{id}/search?text=花
GET /api/v1/projects/{id}/search           # 字種一覧（出現数順）
```

### 編集履歴は監査ログではなく教師データ

`activity` に「誰がどの文字をどう直したか」を追記のみで記録する。後付けが効かないので初版から記録している。

### コマ ID は内容から決定的に導く

`sha256(iiif_canvas_id ?? image_url)` の先頭 20 hex。同じ画像を二度登録しても同じ行を指すので、
**再インポートが冪等**になる。TS 側と Python 側に同じ検証ベクタのテストを置いてある。

### レビューの段階

```
未着手 → 作業中 → 確認待ち → 承認済
             (editor)   (reviewer 以上)
```

editor ができるのは「確認を依頼」まで。承認できるのは reviewer 以上。
自分で立てた旗と、他人が確認した旗を区別するため。

## モデル

| 用途 | モデル |
|---|---|
| 文字検出（古文書） | `nakamura196/yolov11x-komonjo-char` |
| 文字検出（古典籍） | `nakamura196/yolov11x-codh-char` |
| 単字認識 | `nakamura196/metom-komonjo-onnx` ほか |
| 花押検出 | `nakamura196/yolov5-kao` |

花押検出は YOLOv5x で、文字検出とは ONNX の出力レイアウトが違う（v5 系 `[batch,N,6]` / v11 系 `[batch,5,N]`）。
`DetectorSpec.layout` で分岐し、後処理は `web/src/inference/kao.ts` にある。入力は 1024 固定。

モデルの配信元は `NEXT_PUBLIC_MODEL_URL_TEMPLATE` で差し替えられる（[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)）。

## 開発

変更を出す前に、CI と同じ確認を通す。

```sh
./scripts/check.zsh           # 型・テスト・lint・CLI・契約
./scripts/check.zsh --build   # 上に本番ビルドを足す
```

手元での起動は [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。Issue や PR を出す前に [CONTRIBUTING.md](CONTRIBUTING.md) を読むこと。

## 謝辞

推論コア（`web/src/inference/`）は [kuzushiji-web](https://github.com/nakamura196/kuzushiji-web) からの移植。

## 引用

研究で Shirushi を使った場合は引用してほしい。書誌は [CITATION.cff](CITATION.cff) にある。GitHub の「Cite this repository」から APA と BibTeX の形でも取れる。

## ライセンス

[Apache-2.0](LICENSE)。

**モデルの重みと学習データセットはこのリポジトリに含まれない**（実行時に配信元から取得するだけ）ので、
利用条件は各配布元のものが適用される。確認すべきことは [NOTICE](NOTICE) にまとめてある。
画像も保存しないため、公開プロジェクトを外部に見せる場合は、画像の出典と利用条件をプロジェクトの `attribution` に書くこと。

作者: 中村 覚（東京大学）
