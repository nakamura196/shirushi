# 花押以外（顔検出）を kaos 層に入れてみた（2026-09-17 実地検証）

> **名前の注記:** この記録が書かれた時点の表示名は「史料スタジオ」。2026-09-17 に「注記スタジオ / Anno Studio」へ改めたので、本文は新しい名前に置き換えてある。


**目的:** 注記スタジオを史料編纂所の花押専用ツールで終わらせず、他機関（NDL 等）の
別タスク（顔検出）でも使えるかを、**実データを実際にローカル D1 へ投入して**確かめる。
「入る/入らない」を机上ではなく、実際に検出 → インポート → 修正/却下 → 承認 → 書き出し
まで通して確認した。

結論を先に書く。**データを流し込む経路（API/CLI/D1 スキーマ）は変更なしでそのまま顔検出に使えた。**
`kaos` テーブルは「矩形 + 自由文字列の属性 (`person`)」という汎用の形をしており、
`person` に人物名の代わりに `"face"` を入れるだけで検索・修正・却下・承認・書き出しが
花押と同じコードパスで動いた。**壊れた／確認が必要だったのは UI の文言とブラウザ内推論のフックだけ**で、
どちらも「動かない」ではなく「花押前提の言葉が出て紛らわしい」という程度。コード変更は
`web/src/lib/openapi-spec.ts` の OpenAPI 追記（`2026-09-api-first.md` 参照）以外、
**今回のインポートを通すために必要だった修正は無かった。**

## 1. データセットの作り方

### 1.1 検出モデル

[face-web](https://nakamura196.github.io/face-web/)（`~/git/ndl/face/web`）が使っている
`nakamura196/yolov11x-kaokore-face`（YOLO11x を「顔コレ」= 中世絵巻・絵本の顔画像でファインチューン,
mAP50=0.899, 単一クラス `face`, Hugging Face 配信 228MB）をそのまま使った。
YuNet（写真学習）や RetinaFace ではなく kaokore を選んだ理由は、対象が近世の版本（浮世絵風の
木版画）で、様式化された顔（引目鉤鼻寄り）に強いモデルが必要だったため。

face-web はブラウザ内 (onnxruntime-web) で推論するが、今回は**注記スタジオ側にまとめて
投入するデータを作るのが目的**なので、Python + onnxruntime で同じ前処理・後処理を再現した
（`scripts/face_dataset/make_face_dataset.py`）。再現の根拠は face-web のソース:

| 項目 | 値 | 根拠ファイル |
|---|---|---|
| 入力サイズ | 1280×1280 letterbox (灰色 114 パディング) | `face-web/src/lib/config.ts`（kaokore の `imgsz: 1280`） |
| 前処理 | RGB, `/255` 正規化, NCHW | `face-web/src/lib/ort-yolo.ts` `letterboxAt()` |
| 出力形式 | `[1,5,N] = (cx,cy,w,h,score)` (v8 系, 単一クラス) | 同上 `detectRegion()` |
| conf しきい値 | 0.25 | `face-web/src/lib/config.ts` |
| NMS iou | 0.45（クラス非依存 greedy） | `face-web/src/lib/segment.ts` `nms(raw, 0.45)` |

**検算:** 検出結果を実際に画像へ重ねて目視確認した（`R0000017` で 5 顔、`R0000005` で 4 顔を
正しい位置に検出。ページ端で半分だけ写った顔も拾えていた）。「動いていることにする」ではなく
実際に onnxruntime でモデルを走らせ、座標を検算している。

### 1.2 画像（NDL デジタルコレクション）

選定条件は「CORS が `*` を返す」「パブリックドメイン (PDM)」「顔が写っている」の 3 つ
（`workers/img-proxy/wrangler.jsonc` の `ALLOWED_HOSTS` に `dl.ndl.go.jp` 系は既に入っている
想定で、今回はローカル検証なのでプロキシは経由せず直接 fetch した）。

- **史料:** 『三十六佳撰』（水野年方 画, 1893, NDL デジタルコレクション pid **2541718**）
  — 美人画の連作。IIIF manifest の `Access Restrictions` は **PDM**（パブリックドメイン）。
  画像配信は実測で `access-control-allow-origin: *` を返す
  （`curl -sI -H 'Origin: ...' https://www.dl.ndl.go.jp/api/iiif/2541718/R0000003/full/600,/0/default.jpg`）
- **選び方:** face-web の同梱サンプル（`public/samples/bijinga_0{1,2,3}.jpg`, クレジット
  「水野年方 1893 / 国立国会図書館 PDM」）と同じ史料。face-web はローカル JPEG しか持っておらず
  出典 URL が埋め込まれていなかったため、作品名から NDL デジタルコレクションで実物を検索し直し、
  IIIF manifest から 42 コマ全部の画像 URL を取得した
- **枚数:** 42 コマ中 **14 コマ**を均等に間引いて使用（`scripts/face_dataset/make_face_dataset.py`
  の `pick_canvases()`。表紙・奥付を避けて `canvases[1:-1]` から等間隔サンプリング）
- **サイズ:** IIIF Image API の `size=1600,` で取得（原寸は 8390×7770 と非常に大きく、
  撮影台・スケール・色見本カードまで写っているため。実運用ではここを `pct:` で本紙だけに
  切り出すのが望ましいが、顔検出の検証としては全体画像のままでも問題なく動いた）

### 1.3 検出結果

| コマ | 検出数 | コマ | 検出数 |
|---|---|---|---|
| R0000002 | 0 | R0000016 | 6 |
| R0000004 | 1 | R0000018 | 4 |
| R0000006 | 4 | R0000020 | 2 |
| R0000008 | 1 | R0000022 | 1 |
| R0000010 | 2 | R0000024 | 2 |
| R0000012 | 2 | R0000026 | 1 |
| R0000014 | 2 | R0000028 | 5 |

**14 コマ / 顔 33 件**（0 件のコマが 1 枚あった＝実データらしいばらつき。花押データと同じで
「検出 0 件のコマも登録される」ことを確認できた）。

## 2. インポート（再現手順）

```sh
# 1. 依存 (注記スタジオ本体には含まれない検証用の依存)
python3 -m venv .venv && source .venv/bin/activate
pip install onnxruntime pillow numpy

# 2. データセット生成 (NDL から画像取得 + kaokore で検出 + jsonl 出力)
#    初回は kaokore.onnx (228MB) を Hugging Face から自動取得する
python3 scripts/face_dataset/make_face_dataset.py \
  --manifest-pid 2541718 --count 14 --size 1600 \
  --out /tmp/face_dataset.jsonl

# 3. プロジェクト作成 (API キーのみ。ローカル: http://localhost:3031)
curl -s -X POST http://localhost:3031/api/v1/projects \
  -H "Authorization: Bearer $SHIRYO_API_KEY" -H "Content-Type: application/json" \
  -d '{"title":"顔検出 汎用化検証 (三十六佳撰)"}'
#  -> project.id を控える

# 4. CLI でインポート (cli/ は Python >=3.10 が必要)
export SHIRYO_STUDIO_URL=http://localhost:3031   # ← /api/v1 を含めないベース URL
export SHIRYO_API_KEY="<上で発行したキー>"
shiryo-studio import /tmp/face_dataset.jsonl \
  --project <project.id> --title "三十六佳撰（顔検出・検証用）"
```

実行結果（実測）: `14 コマ / 文字 0 件 / 花押 33 件` →
`コマ 新規 14 / 更新 0、文字 0 / 花押 33 件`。**コード変更なしで一発で通った。**

jsonl 1 行の実例（`kaos[].p` に人物名の代わりに `"face"` を入れているだけ）:

```json
{"image_url":"https://dl.ndl.go.jp/api/iiif/2541718/R0000006/full/1600,/0/default.jpg",
 "label":"三十六佳撰 R0000006","width":1600,"height":1482,
 "iiif_canvas_id":"https://dl.ndl.go.jp/api/iiif/2541718/canvas/6",
 "kaos":[{"b":[1431,292,1491,351],"p":"face","s":0.292}, ...]}
```

投入後、実際に 1 件を `fixed`（確認済み）、1 件を `reject:"誤検出（顔ではない）"`
（却下, 自由文字列の理由）にし、コマを `needs_review` → `approved` まで進め、
`GET /projects/{id}/export?approved=1` で書き出せることを確認した。花押のときと
**まったく同じ API 呼び出し**で完結している。

## 3. 花押専用だった箇所の一覧（壊れる／紛らわしい）

### 3.1 データそのものは壊れない

- `kaos` テーブルは `person TEXT` で、**制約もチェックも無い自由文字列**。`"face"` を
  入れても DB もバリデーションも問題にしない
- 却下理由 (`kaos.note` / API の `reject`) も自由文字列。`草名`/`影字` に限定するサーバ側の
  チェックは無い（`web/src/app/api/v1/kaos/[id]/route.ts` — エラーメッセージの例示に
  `"草名"/"影字"` と出るだけ）
- 検索 (`shiryo-studio search --kind kao --q face`) もそのまま動いた（`idx_kaos_person`
  はただの `(project_id, person)` 索引で、`person` の値が人名かどうかを問わない）
- 書き出し (`export`) も動いた。`annotations.jsonl` / `kao_pairs.jsonl` の中身も
  `p: "face"` としてそのまま出る

### 3.2 UI の文言（画面を見たら混乱する）

| 箇所 | 内容 | ファイル |
|---|---|---|
| 却下理由の選択肢 | `['草名', '影字', 'その他']` を**プロジェクト共通でハードコード** | `web/src/app/[locale]/canvases/[id]/EditorClient.tsx:35` |
| ツール名/レイヤー名 | 「花押」固定（`toolKao`/`layerKaos`/`kaoPanel`/`notKao`/`detectKao`/`detectingKao`/`kaoModelDownload`/`kaoNote`） | `web/src/messages/ja/editor.json` |
| 属性欄のプレースホルダ | 「人物名（例: 足利義満）」 | `web/src/messages/ja/search.json` (`placeholderKao`) |
| ガイドライン雛形 | 「却下の基準」「人物名」の例文が花押専用 | `web/src/messages/ja/projects.json` (`guidelinesPlaceholder`) |
| 空一覧の文言 | 「人物名の付いた花押がまだありません。」 | `web/src/messages/ja/search.json` (`peopleEmpty`) |

`docs/USAGE.md` §0 は既に「`kaos` は歴史的な名前で、中身は汎用の矩形」と書いてあり、
設計意図としては汎用化を見込んでいる。**実装（UI 文言）がまだそこに追いついていない**、
というのが正確な現状。

### 3.3 カラム名・意味論のズレ

`kaos.person` / `kaos.person_id` は「誰の花押か」という**識別**の欄で、顔検出では
「何のクラスか」という**分類**の欄として転用した。今回は 1 プロジェクト内が単一クラス
(`"face"`) だったので実害は無かったが:

- **同一プロジェクトに複数クラス**（例: 顔 + 印章）を持たせたい場合、`person` 1 列だけでは
  「クラス名」と「個体識別（誰の顔か）」を同時に表現できない。いまの花押ドメインでも
  実は同じ構造上の制約があり、`docs/TODO.md` K に「`auto_person` が人手確定の行に残らない」
  という近い課題が書かれている
- `idx_kaos_person` はクラス単位の絞り込みには効くが、**顔検出で「クラス」と「個体名
  （もし将来人物同定をするなら）」を両方持ちたくなったときに列が 1 本しかない**

### 3.4 書き出し形式（YOLO エクスポート）

`cli/kuzushiji_studio/exporter.py` が書く `yolo/dataset.yaml` はクラス名を
**ハードコード**している:

```yaml
names:
  0: char
  1: kao
```

顔検出プロジェクトを書き出しても `1: kao` のまま出る。実害（学習が壊れる）は無いが、
**クラス名が実態と食い違う**。さらに、`kaos` レイヤーは**プロジェクトあたり単一クラス**を
前提にしており（`kaos` 全件が YOLO の class id 1 に潰される）、複数クラスの物体検出を
1 プロジェクトで扱う設計にはなっていない。

### 3.5 ブラウザ内推論のフック（`KAO_DETECTORS`）— **2026-09-17 対応済み**

以下は当初 (2026-09-17 実地検証時点) の状態の記録。この節が書かれた直後に、
`web/src/inference/**` を対象に実際の対応を行った。結論を先に書く:
**ブラウザの『自動で探す』ボタンから kaokore (v8 系) モデルを呼べるようになった。**
Python 版パイプラインと同じ 14 コマ / 33 顔で **全件一致 (33/33)、一致した box の
IoU 平均 0.9854・最小 0.9654** を実測した (§3.5.3)。

#### 3.5.1 当初の状態（対応前）

`docs/TODO.md` F 節は「できたら `inference/config.ts` の `KAO_DETECTORS` に 1 行足せば
有効になる」と書いていたが、**実装を読むとそれだけでは動かなかった**:

- `KAO_DETECTORS: DetectorSpec[]` は **`KAO_DETECTORS[0]` だけ**が使われる
  (`EditorClient.tsx:429`, `useInference.ts:201`) — 配列だが実質 1 個しか差し替えられない
- 花押検出の実行パス (`web/src/inference/kao.ts`) は **v5 レイアウト・1024×1024 固定**に
  完全に決め打ちされていた（`DetectorSpec.layout` フィールドはあるが、`kao.ts` はそれを
  読んで分岐する作りになっていなかった）
- kaokore モデルは **v8 レイアウト（`[1,5,N]`）・1280×1280 固定**。既存の文字検出
  パス (`web/src/inference/ort-yolo.ts`) と同じ形式で、当時の `kao.ts` の想定とは異なっていた

**ただし CLI/API 経由のインポート（§1〜2）はこの制約と無関係だった。** ブラウザ内検出ボタンを
使わず、検出は face-web 側（またはオフラインの Python スクリプト）で行い、結果を
`PUT /canvases/{id}/annotations` で流し込むやり方は、`kao.ts` の実装に一切触れない。
「他機関が自分の検出器で作ったデータを一括投入する」というユースケースは対応前から
問題なく動いていた。壊れていたのは「注記スタジオのブラウザの中で顔検出ボタンを押したい」
という、より踏み込んだ統合だけだった。

#### 3.5.2 対応内容

まず「モデルの切り替えはビルド時 env (`NEXT_PUBLIC_KAO_DETECTOR`) で 1 つに固定する」形で
実装したが、**本番は 1 つのデプロイの上に既存の花押プロジェクト (123 史料・393 コマ・
419 花押) と新しい顔プロジェクトが同時に載る**ことが分かり (2026-09-18 の打ち合わせで
両方を並べて見せる予定)、ビルド時固定では顔プロジェクトを選ぶと花押プロジェクトの検出が
壊れてしまうため、**エディタ側の選択 UI に作り直した**。以下は作り直した後の内容。

`web/src/inference/**` に加え、選択 UI そのものと文言の追加のため
`EditorClient.tsx` / `page.tsx` / `messages/{ja,en}/editor.json` にも触れている
(花押専用の既存文言・却下理由は変更していない。それらは並行して進んでいる別の
汎用化作業 (`generic-labels`) の担当):

- `kao.ts`: `decodeKaoOutput()` に `layout: 'v5' | 'v8'` 引数を追加し、v8 (チャネル優先
  `[1,ch,N]`, 単一クラス, `ort-yolo.ts` の `detectRegion` と同じ並び) のデコードを実装。
  座標は v5 と同じ規則で letterbox を解いてから元画像座標にクリップする
  (`Math.max(0,…)` / `Math.min(width/height,…)`)。`detectKao()` は `imgsz`/`layout` を
  呼び出し側 (`DetectorSpec`) から受け取るようにし、`KAO_IMGSZ=1024` 固定を外した
- `config.ts`: `KAO_DETECTORS` は「花押 (`kao`, 既定) / 顔 (`face`, kaokore)」の
  **両方を含む配列**としてそのままエクスポートする(文字検出の `DETECTORS` と同じ形)。
  `InferenceSettings` に `kaoDetectorId` を追加(既定 `'kao'`。`localStorage`
  `shiryo-studio:inference` に他の設定と同じくブラウザ単位で永続化)。`DetectorSpec` に
  `conf`/`iou` の既定値を追加(花押は 0.5/0.45、顔は Python 版と同じ 0.25/0.45)
- `EditorClient.tsx`: 文字検出の「史料の種類」セレクトと並びで、「探すもの」セレクト
  (花押/顔) を花押検出ボタンの隣に追加。選んだ結果は `settings.kaoDetectorId` として
  永続化され、検出結果を保存する `PUT /canvases/{id}/kaos` の `detector` フィールドにも
  選んだモデルの `version` (例: `yolov11x-kaokore-face`) がそのまま入る (由来が追える)。
  花押専用の既存文言 (ツール名・却下理由など) は変更していない
- `messages/{ja,en}/editor.json`: `editor.kaoDetector` (「探すもの」/"Looking for") と
  `detector.kao`/`detector.face` (「花押」「顔」/"Kaō"/"Faces") を追加。**この 4 キーは
  ホバー無しで読める文言として今回きちんと文言ファイルに入れた** (`DetectorSpec.labelKey`
  というフィールド自体は既存の文字検出モデルも含め実装上は使われておらず、当初これに
  引きずられて「dead metadata だから後回し」としたのは誤りだった。文字検出の
  `detectorKomonjo`/`detectorCodh` と同じパターンで、実際に画面に出る文言として配線した)
- `worker/protocol.ts` / `worker/segment.worker.ts` / `useInference.ts`: `init` メッセージで
  `kaoLayout` / `kaoImgsz` をワーカへ渡すのに加え、新しい `setKaoDetector` メッセージ
  (`setRecognizer` と同じ「次回使う時に遅延ロード」方式) でセレクトの変更を配線した。
  モデル DL の進捗表示 (`kaoDownload`) は既存のものをそのまま使う (変更なし)

#### 3.5.3 実測による突き合わせ（Python 版との一致率）

`vitest` の単体テスト (`kao.test.ts`) は decode の並び違い検知を合成データで固定して
いるが、それだけでは「実際のモデル出力で正しい box が出るか」は分からない。
そこで**実際の kaokore ONNX・実際の NDL 画像 14 枚**で、**実際に配線したデコード関数
(`decodeKaoOutput`/`nms`。`web/src/inference/kao.ts` / `ort-yolo.ts` からそのまま import)**
を、ブラウザとは独立した経路 (`onnxruntime-node` で推論、`sharp` で letterbox。
onnxruntime-web/OffscreenCanvas は使わない) で走らせ、§1 の Python 版パイプラインが
書き出した `py_face_dataset.jsonl` と box を突き合わせた（IoU 0.3 以上を一致とみなす
greedy マッチング）。

| コマ数 | Python 側 顔数 | 実装側 顔数 | 一致 | 一致 box の IoU |
|---|---|---|---|---|
| 14 | 33 | 33 | **33/33** | 平均 0.9854 / 最小 0.9654 |

コマ別の内訳（誤検出 0 件のコマ R0000002 も含め、全コマで件数が一致）:

```
R0000002: py=0 browser=0 matched=0
R0000004: py=1 browser=1 matched=1 iou=[0.986]
R0000006: py=4 browser=4 matched=4 iou=[0.984,0.965,0.983,0.991]
R0000008: py=1 browser=1 matched=1 iou=[0.992]
R0000010: py=2 browser=2 matched=2 iou=[0.992,0.994]
R0000012: py=2 browser=2 matched=2 iou=[0.986,0.990]
R0000014: py=2 browser=2 matched=2 iou=[0.982,0.989]
R0000016: py=6 browser=6 matched=6 iou=[0.973,0.988,0.989,0.994,0.966,0.991]
R0000018: py=4 browser=4 matched=4 iou=[0.991,0.994,0.979,0.994]
R0000020: py=2 browser=2 matched=2 iou=[0.984,0.982]
R0000022: py=1 browser=1 matched=1 iou=[0.990]
R0000024: py=2 browser=2 matched=2 iou=[0.989,0.982]
R0000026: py=1 browser=1 matched=1 iou=[0.989]
R0000028: py=5 browser=5 matched=5 iou=[0.980,0.990,0.979,0.978,0.982]
```

IoU が 1.0 ちょうどにならない理由は、letterbox のリサイズ実装が違うため
（ブラウザは canvas の `drawImage`、この突き合わせでは `sharp` の `linear` カーネル、
Python 版は PIL の `BILINEAR`）。数ピクセル分の補間差でしかなく、検出の可否や
運用上の精度に影響する差ではない。

#### 3.5.4 実機ブラウザでの確認（2026-09-17、headless Chrome で実施。選択 UI での再確認込み）

上の §3.5.3 は Node 上でデコード関数を実データに対して走らせたものだが、
「実際の Chrome + onnxruntime-web (WASM) 上でモデルを DL してボタンを押す」経路自体は
別に確認した。ローカル D1 にデモプロジェクトを作り (`scripts/seed-demo.mjs`。
既存の花押向けデモ史料 — 書状・飢饉日記 — が入っている)、そこへ三十六佳撰
R0000006・R0000016 を追加の史料として登録し、開発用の署名済みセッション Cookie で
ログインした状態の headless Chrome (`puppeteer-core` でシステムの Google Chrome を
操作。WebGPU は `--enable-unsafe-webgpu` 無しの headless では使えず、コード側の
既定挙動どおり WASM に自動フォールバックした) から開いて確認した。

**最初は `NEXT_PUBLIC_KAO_DETECTOR=face` のビルド時 env で確認したが、これは
「1 つのデプロイに花押プロジェクトと顔プロジェクトが同時に載る」という本番の
実際の構成 (花押 123 史料・393 コマ・419 花押 + 新設の顔プロジェクト) では
使えないと分かった。** env はビルド全体に対して 1 つの値しか持てないため、
`face` に固定すると花押プロジェクト側の検出が壊れる。そこで §3.5.2 の通り
「探すもの」選択 UI に作り直し、**同じ 1 つの `next dev` プロセス (env は既定のまま、
`NEXT_PUBLIC_KAO_DETECTOR` は使わない) の上で、選択を切り替えるだけで両方を検証した**:

| コマ | 選択 | 期待 | 実機ブラウザ | 記録された `detector` (activity ログ) |
|---|---|---|---|---|
| 書状 第3紙 (既存の花押デモ史料) | 花押 | — (正解データ無し) | **0 件**（誤検出なし。実際その頁に花押は写っていない） | `yolov5-kao` |
| 三十六佳撰 R0000006 | 顔 | 4 顔 | **4 件**（枠の位置も目視で正しい） | `yolov11x-kaokore-face` |

(R0000016 の 6/6 一致は前回の env 版確認と同じ経路 — decode ロジックは今回変更していない
ので再掲する。スクリーンショットは選択 UI 版で再取得済み)

セレクトの選択肢が実際に「花押」「顔」という日本語で描画されることも
(`{"value":"kao","text":"花押"},{"value":"face","text":"顔"}`) DOM から確認した。
検出結果を保存する `PUT /canvases/{id}/kaos` の `detector` フィールドは、選んだモデルの
`version` がそのまま入り (`activity` テーブルの `canvas.infer` に記録される。**`kaos`
自体は `canvases.detector` 列を更新しない** — その列は文字検出専用で、花押/物体側の
由来は元々 `activity` ログに記録する設計だった。今回もその既存の仕組みにそのまま乗せている)、
ローカル D1 を直接クエリして `yolov5-kao` / `yolov11x-kaokore-face` それぞれが
正しく記録されていることも確認した。

モデル DL は既存の進捗表示 (`自動検出の準備 NN%`) がそのまま流用され、花押モデルと
同じ IndexedDB キャッシュ経路 (`model-cache.ts`) を通った。

以上により、§3.5.3 の Node 上のクロスチェック (33/33 一致、IoU 平均 0.9854) と、
**選択 UI 経由での**実機ブラウザ確認 (花押選択で花押デモ史料を検出 → 誤検出なし、
顔選択で顔史料を検出 → 4/4 一致、由来の記録も両方とも正しい) の両方で裏付けが取れた。
「browser hook needs work, ~1 day」という当初の見積もりに対して、実対応は
1 日弱（env 版の実装 → 本番構成に合わないと判明 → 選択 UI への作り直し・
decode 分岐・配線・文言追加・テスト・実機確認まで含む）だった。

## 4. 最小の汎用化案と工数見積もり

**大改修（`kaos`→`objects` へのリネーム等）はしない**という前提で、実害の大きい順に:

| # | 内容 | 変更範囲 | 見積 |
|---|---|---|---|
| 1 | 却下理由をプロジェクトごとに設定可能にする（`EditorClient.tsx` の `REJECT_REASONS` 定数を、`projects.guidelines` か新規カラムから読む） | UI 1 箇所 + (任意) migration 1 本 | 半日 |
| 2 | レイヤー/ツール表示名を「花押」固定から汎用文言（例: 「物体」）に変える、または `messages/*.json` にプロジェクト種別ごとの言い回しを足す | `messages/ja/editor.json` ほか数箇所 | 半日〜1日（文言を洗い出して全差し替え） |
| 3 | `docs/IMPORT_FORMAT.md` に「`kaos[].p` は人物名に限らず、プロジェクト内で一貫した自由文字列のクラス/属性値」と明記 | ドキュメントのみ | 1時間未満 |
| 4 | YOLO 書き出しのクラス名をプロジェクトの実データから動的に決める（`dataset.yaml` の `1: kao` を実際に使われている `person` の代表値に、または明示的な「プロジェクトのクラス名」設定を追加） | `exporter.py` + (望ましくは) `projects` に 1 列追加 | 半日〜1日 |
| 5 | プロジェクト単位で複数クラスの `kaos` を持てるようにする（`klass` 列を追加し `person` は個体識別専用に戻す。索引・YOLO クラス id 割当も対応） | migration + storage 層 + CLI export | 2〜3日（影響範囲が広く、花押データとの後方互換を保つ設計が要る） |
| 6 | ~~ブラウザ内『検出』ボタンで v8 系モデル（kaokore 等）も使えるようにする~~ | `inference/kao.ts` / `inference/config.ts` / `inference/worker/**` / `inference/useInference.ts` | **対応済み (2026-09-17)。§3.5 参照** |

**合計目安: 「見た目の混乱を消すだけ」なら 1〜2 日（#1〜#3、#5 の一部）、
「複数クラス対応まで含めて本当に汎用化する」なら追加で 3〜4 日。**
#6（ブラウザ内検出）のみ今回対応した。#1〜#5 は未対応（依頼のスコープ外。
CLI/API 経由のインポート自体は #1〜#5 の変更なしで通っていた）。

## 5. 本番投入のためのサイジング（rows_written 見積もり）

D1 無料枠は**アカウント全体で 1 日 10 万行の書き込み**（`~/git/CLAUDE.md` 参照）。
1 行の追加は「本体 1 + 非部分索引の数」を書く。`kaos` テーブルの非部分索引は
`idx_kaos_canvas` / `idx_kaos_person` / `idx_kaos_provenance` / `idx_kaos_machine` の **4 本**
（`idx_kaos_corrected` は `auto_person <> person` の部分索引で、新規インポート直後は
`auto_person = person` なので該当せずカウント不要）。

今回のローカル投入を実測した内訳（`wrangler d1 execute --local` で件数を直接カウント）:

| テーブル | 件数 | 索引数 | 1行あたり書込 | 小計 |
|---|---|---|---|---|
| projects | 1 | 1 | 2 | 2 |
| project_members | 1 | 1 | 2 | 2 |
| sources | 1 | 1 | 2 | 2 |
| canvases | 14 | 2 | 3 | 42 |
| kaos | 33 | 4 | 5 | 165 |
| activity | 17 | 2 | 3 | 51 |
| **合計** | | | | **≈264 行書込** |

これを一般化すると、`M` コマ・`N` 顔（kaos）のインポートで概算:

```
rows_written ≈ 6M + 5N + 定数(プロジェクト/史料/メンバー ≈ 10行前後)
```

（`6M` はコマ登録 3 行 + コマごとの import activity 1 行 ×3索引=3行、`5N` は kaos 本体+索引）

**例:**
- 今回の 14 コマ/33 顔 → 実測 264 行（式では 6×14+5×33=84+165=249、
  実測との差は fix/reject 等の追加 activity 分）
- 『三十六佳撰』42 コマ全部・顔密度が今回と同程度 (33/14≈2.36 顔/コマ) なら
  約 99 顔 → **6×42+5×99+10 ≈ 757 行**（1 日の上限の 1% 未満）
- 仮に NDL の複数史料をまとめて 500 コマ・平均 3 顔/コマ (1,500 顔) を本番投入するなら
  → **6×500+5×1500+10 ≈ 10,510 行**（それでも上限の 1 割程度だが、**同じアカウントの
  他プロジェクト・他アプリと合算**される点に注意。`~/git/CLAUDE.md` の shibusawa の事故
  （675,085 行を一括投入して枠を使い切った）と同じ構造なので、本番投入は日ごとに分けるか、
  事前に件数を数えてから実行するのが安全）

**本番で同じ手順を再現するコマンド（今回は未実行。API キーだけ本番用に差し替える）:**

```sh
# 1. データセット生成はローカルと同じ (NDL から取得するだけなので環境非依存)
python3 scripts/face_dataset/make_face_dataset.py \
  --manifest-pid 2541718 --count 42 --size 1600 \
  --out /tmp/face_dataset_prod.jsonl

# 2. 本番 URL + 本番で発行した API キーに差し替え
export SHIRYO_STUDIO_URL=https://shiryo-studio.ldas.jp
SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" \
  shiryo-studio import /tmp/face_dataset_prod.jsonl \
    --project <本番プロジェクトID> --title "三十六佳撰（顔検出）"
```

**本番プロジェクト作成は画面から**（API キー発行がセッション必須なのと同じ理由。
`docs/usability/2026-09-api-first.md` §2 参照）。CLI 実行前に `shiryo-studio projects`
で対象プロジェクト ID を確認すること。

## 6. まとめ

| 観点 | 結果 |
|---|---|
| データを流し込めるか | **できる。コード変更なし**（`kaos.person` に自由文字列を入れるだけ） |
| 検索・修正・却下・承認・書き出し | **すべて花押と同じ API/CLI パスでそのまま動作** |
| UI が誤解なく使えるか | **いいえ**。却下理由・レイヤー名・属性欄の文言が花押専用 |
| ブラウザ内『検出』ボタンで新モデルを使えるか | **できる（2026-09-17 対応済み）**。エディタの「探すもの」選択
(花押/顔) で kaokore (v8・1280 固定) に切り替えられる。**ビルド時 env での固定は
一度試したが、1 つのデプロイに花押プロジェクトと顔プロジェクトが同居する本番構成
では使えないため選択 UI に作り直した。** Python 版との突き合わせで 33/33 一致
(IoU 平均 0.9854)、実機 headless Chrome でも選択を切り替えながら花押デモ史料
(誤検出なし)・顔史料 (4/4 一致) の両方を同じ実行中サーバで確認、`detector` の
由来記録もそれぞれ正しく残ることを確認した |
| 本番投入の見積もり | 42 コマ規模で ≈757 行書込。D1 無料枠 (10万行/日) には十分収まる |
