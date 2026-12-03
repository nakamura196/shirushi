# 注記スタジオは本当に API ファーストか（2026-09-17 実地検証）

> **名前の注記:** この記録が書かれた時点の表示名は「史料スタジオ」。2026-09-17 に「注記スタジオ / Anno Studio」へ改めたので、本文は新しい名前に置き換えてある。


やったこと: `web/src/app/[locale]/**` の画面操作を全部洗い出し、対応する
`/api/v1` ルートが（セッション Cookie だけでなく）API キーで叩けるかを実装を読んで確認し、
実際にローカルで API キーだけを使って一連のライフサイクル（プロジェクト作成 → メンバー招待 →
史料/コマ登録 → 注記投入 → 修正/却下 → 確認依頼 → 承認 → 書き出し）を通した。
CLI (`cli/`) が同じ操作をどこまでカバーしているかも確認した。

結論を先に書く。**データ層とアプリの中核 API は本当に API ファースト**（`web/src/lib/client.ts`
のコメントどおり、画面も `/api/v1` を叩くだけで、Cookie と API キーは `withAuth` で対等に扱われる）。
ただし **CLI は API のごく一部しか露出しておらず**、「CLI だけで一通り回す」はまだできない。
**OpenAPI の記述は実装から 1 エンドポイント分ずれていた**（今回修正済み）。

## 1. 画面の操作 → API → API キーで叩けるか → CLI コマンド

`web/src/lib/client.ts` が「画面も CLI も同じ `/api/v1` を通る」設計を強制しているため、
今回確認した範囲では **API キーで叩けない画面操作は無かった**（認証は `web/src/lib/api.ts`
の `withAuth`/`authenticate` が Cookie と `Authorization: Bearer` を対等に扱う一箇所に
集約されている）。ギャップがあるのは主に **CLI 側の露出不足**。

| 画面の操作 | API ルート | API キーで可 | CLI コマンド | 備考 |
|---|---|---|---|---|
| ログイン | `/api/auth/google/start` 等 | — (設計通りセッションのみ) | — | Google OAuth。自動化不可は意図通り |
| API キー発行 | `POST /api/v1/keys` | ✗ (**意図的**) | — | `via !== 'session'` を弾く。鍵から鍵を増やせないようにする安全策 |
| API キー一覧/削除 | `/api/v1/keys` | 一覧は✓ / 削除は✗(意図的) | `shiryo-studio keys`（一覧のみ） | |
| プロジェクト作成 | `POST /api/v1/projects` | ✓ | **無し** | 実地で確認: API キーのみで作成できた |
| プロジェクト編集(公開範囲・ガイドライン等) | `PATCH /api/v1/projects/{id}` | ✓ | **無し** | |
| メンバー招待/権限変更/削除 | `/api/v1/projects/{id}/members` | ✓ | **無し** | メール未ログインでも招待可 |
| 史料の作成 | `POST /api/v1/projects/{id}/sources` | ✓ | `shiryo-studio import` が内部で自動作成 (`reuse:true`) | 単独で史料だけ作る CLI コマンドは無い |
| コマの一括登録 | `POST /api/v1/projects/{id}/canvases` | ✓ | `shiryo-studio import`（jsonl/coco/curation 経由） | |
| 注記の一括投入(推論結果/インポート) | `PUT /api/v1/canvases/{id}/annotations` | ✓ | `shiryo-studio import` | |
| 文字 1 件の追加/修正/削除 | `/api/v1/canvases/{id}/chars`, `/api/v1/chars/{id}` | ✓ | **無し** | |
| 花押(物体)1 件の追加/修正/却下/削除 | `/api/v1/canvases/{id}/kaos`, `/api/v1/kaos/{id}` | ✓ | **無し** | 却下は `reject` に理由文字列を渡すだけ。定型語のハードコードは無い（後述） |
| コマの段階を1件ずつ動かす(確認依頼/承認/差し戻し) | `PATCH /api/v1/canvases/{id}` | ✓ | **無し** | 承認は reviewer 以上のみ (403 で確認済み) |
| コマの段階をまとめて動かす | `POST /api/v1/projects/{id}/canvas-status` | ✓ | **無し** | TODO.md K「実運用で最初にやること」と書かれている中核 API なのに CLI に無い |
| コメント/添削希望 | `/api/v1/canvases/{id}/comments`, `/api/v1/comments/{id}` | ✓ | `shiryo-studio comments` | |
| 通知 | `/api/v1/projects/{id}/notifications` | ✓ | `shiryo-studio notifications` | |
| 手本/追認(marks) | `/api/v1/canvases/{id}/marks` | ✓ | `shiryo-studio marks` | |
| 検索(字形/語句/人物) | `/api/v1/projects/{id}/search` | ✓ | `shiryo-studio search` | |
| 低信頼順一覧 | `/api/v1/projects/{id}/low-confidence` | ✓ | **無し** | |
| レビュー待ち一覧 | `/api/v1/projects/{id}/review-queue` | ✓ | **無し** | |
| 活動履歴(コマ単位/プロジェクト単位/集計) | `/api/v1/canvases/{id}/activity`, `/api/v1/projects/{id}/activity` | ✓ | **無し** | |
| スナップショット一覧/取り消し | `/api/v1/canvases/{id}/snapshots[/{id}]` | ✓ | **無し** | |
| 書き出し(学習データ) | `GET /api/v1/projects/{id}/export` | ✓ | `shiryo-studio export` | |
| コマの削除 | `DELETE /api/v1/canvases/{id}` | ✓ | **無し** | |
| 変更検知(revision) | `GET /api/v1/canvases/{id}/revision` | ✓ | **無し** | エディタが 15 秒ごとにポーリングする用 |
| 翻刻テキスト層 | `/api/v1/canvases/{id}/text` | ✓ | **無し** | |

## 2. API キーのみでのライフサイクル実走（ローカル）

`web/src/lib/apikey.ts` / `web/src/lib/api.ts` を読んで API キー認証の仕組みを確認したうえで、
ローカル D1 に利用者を直接 INSERT →（本体で使っている HMAC と同じロジックで）セッション Cookie を
自前生成 → `POST /api/v1/keys` で API キーを発行 →**以降は Authorization: Bearer だけ**で
以下を全部通した（すべて `curl` のみ、ブラウザ操作なし）。

```
POST /api/v1/projects                              プロジェクト作成
POST /api/v1/projects/{id}/members                 レビュア役をメール招待
POST /api/v1/projects/{id}/sources                  史料作成
POST /api/v1/projects/{id}/canvases                 コマ登録 (NDLデジタルコレクション画像)
PUT  /api/v1/canvases/{id}/annotations               花押(kaos)2件を一括投入 (st=imported)
PATCH /api/v1/kaos/{id}          {p:"..."}            1件を確認済み (fixed) に
PATCH /api/v1/kaos/{id}          {reject:"草名"}       1件を却下 (rejected, 理由付き)
PATCH /api/v1/canvases/{id}      {status:"needs_review"}  確認依頼
PATCH /api/v1/canvases/{id}      {status:"approved"}      承認 (owner=reviewer以上として通った)
GET  /api/v1/projects/{id}/export?approved=1          承認済みだけ書き出し
```

**詰まった箇所・気づいたこと:**

- **API キー発行だけはセッション必須**（意図的。README/コード内コメントに明記されている）。
  初回だけブートストラップが要る。今回はローカル D1 に直接 INSERT + Cookie 偽造で突破したが、
  本番でこれをやるには通常どおり Google ログイン→画面で 1 回発行、が唯一の道
  （`docs/USAGE.md` 等には「セッション必須」の一文はあるが、
  「じゃあ本番で無人スクリプトから初回キーをどう取るか」の運用手順は文書化されていない）
- CLI の `SHIRYO_STUDIO_URL` は **`/api/v1` を含めないベース URL**。README/IMPORT_FORMAT.md の
  例はどちらも `https://shiryo-studio.example.workers.dev`（ベースのみ）で実は正しいが、
  最初 `.../api/v1` まで含めて渡して 404 を踏んだ。ここは書き方どおりにすれば問題なし
  （ドキュメント自体に誤りは無い。念のため記録）
- 却下理由 (`reject`) は API 側では**自由文字列**（"草名"/"影字" に限定するチェックは無い）。
  UI だけが `草名/影字/その他` の 3 択に固定している（詳細は
  `docs/usability/2026-09-face-dataset.md`）
- 承認 (`PATCH canvases/{id} {status:"approved"}`) は `role >= reviewer` でないと 403。
  今回のテスト利用者は `owner`（`satisfiesRole` で reviewer 以上を満たす）なので通った

以上、**ライフサイクル全体が API キーのみで完結した**。画面を一切使わずに校訂 1 件分の
一生（登録 → 投入 → 修正 → 却下 → 依頼 → 承認 → 書き出し）を再現できている。

## 3. OpenAPI が実装とずれていた（見つけて修正）

`web/src/lib/openapi-spec.ts` の `paths` を実装ファイル一覧
(`web/src/app/api/v1/**/route.ts`) と突き合わせたところ、
**`POST /api/v1/projects/{id}/canvas-status` が丸ごと抜けていた。**

このエンドポイントは `docs/TODO.md` 「K. 実データを入れて分かったこと」に
「実運用で最初にやることがこれ」と書かれている中核 API（数百コマを一括で
`needs_review` に進める）で、影が薄いエンドポイントではない。

**このドキュメント作成の一環として `web/src/lib/openapi-spec.ts` に追記済み**
（`GET /api/openapi` で反映を確認済み）。ただし **OpenAPI 定義とルートファイル一覧を
突き合わせる自動テストは存在しない**（`scripts/check.zsh` の「契約」チェックは
コマ ID の検証ベクタとマイグレーション連番だけを見ている）。今回のような drift は
今後も手動で気づくまで残る。**契約テストとして
「`web/src/app/api/v1/**/route.ts` の export 一覧と openapi-spec.ts の path+method 一覧が
一致する」を機械的に検証するテストを足すことを推奨する**（未実装。今回は時間の都合で
ドキュメント修正のみ行った）。

## 4. CLI のギャップ（最大の発見）

**CLI (`cli/`) は「投入・検索・書き出し・協働の周辺」しかカバーしていない。**
プロジェクトのライフサイクルの根幹（作成・メンバー管理・段階遷移・承認）は
CLI から一切できず、`curl` か画面が必要。

```
現在の CLI コマンド: projects(一覧のみ) / import / export / search / comments / notifications / marks / keys
```

依頼元タスクが挙げた「主なバッチ操作」を基準にすると:

| 操作 | CLI で可能か |
|---|---|
| create project | ✗ **無い** |
| register sources/canvases | △ `import` が内部でやってくれるが、注記無しでコマだけ登録する用途には使いにくい（`chars`/`kaos` が空でも動くとはいえ、コマンドの主目的が「検出済みデータの投入」なので、命名・ヘルプ文言が「登録だけしたい」利用者に伝わらない） |
| import annotations | ✓ `import` |
| change stage (needs_review 等) | ✗ **無い** |
| approve | ✗ **無い**（そもそも CLI からの一括承認は API 側も禁止しているので、単発の `PATCH` を叩く 1 コマンドがあればよい） |
| export | ✓ `export` |

**提案（今回は実装していない。CLI 追加は import/export ほど枯れておらず、
今回のスコープでは見送った）:**

- `shiryo-studio project create --title ...` — `POST /projects` を叩くだけの薄いラッパ
- `shiryo-studio members --project <id> --invite <email> --role reviewer` 等
- `shiryo-studio canvas-status --project <id> --to needs_review [--from untouched] [--source <id>]`
- `shiryo-studio approve --canvas <id>` / `shiryo-studio review --canvas <id> --status needs_review`

いずれも `cli/kuzushiji_studio/commands/_common.py` の型に沿って
1 ファイル 1 コマンドで足せる設計になっており（`docs/PARALLEL_WORK.md` 参照）、
実装コスト自体は小さい（`projects.py` が約 20 行、`keys.py` が約 25 行という規模感）。

## 5. まとめ

| 観点 | 評価 |
|---|---|
| API キーでできない画面操作があるか | **無い**（API キー発行という設計上唯一の例外を除く） |
| OpenAPI が実装と一致しているか | **1 エンドポイント抜けていた（修正済み）。自動検証は無い** |
| CLI が主要バッチ操作を全部カバーしているか | **していない**。作成・メンバー管理・段階遷移・承認は CLI に露出が無い |

**優先度順の推奨アクション:**
1. （小・今回実施）OpenAPI に `canvas-status` を追記
2. （中）OpenAPI と実装ルートの一致を CI で機械検証する
3. （中）CLI に `project create` / `members` / `canvas-status` / `approve` を追加し、
   「CLI だけでライフサイクル全体を回せる」を本当の意味で満たす
