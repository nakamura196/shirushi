# 定期の点検（作業履歴の確認と手動バックアップ）

手元から本番（https://anno-studio.ldas.jp）を見る手順。どちらも読むだけで、本番を書き換えない。
秘密は 1Password から実行時だけ読み込み、ディスクに書かない。

## 1. 最近の作業履歴を見る

```zsh
cd web
SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" node scripts/activity-report.mjs --days 7
```

- 直近 7 日に動きのあったプロジェクトだけを、新しい順に出す
- プロジェクトごとに、利用者ごとの件数（編集・点検と、操作の種類ごとの内訳）と、最近の履歴を出す
- `--days 14` で期間を、`--limit 20` で最近の履歴の件数を変えられる
- 使う API は `GET /api/v1/projects` と `GET /api/v1/projects/{id}/activity`（`summary=1&since=…` が集計）。
  集計の中身は [COLLABORATION.md](COLLABORATION.md) §1・§3
- 見えるのは、API キーの持ち主がメンバーになっているプロジェクトだけ
- 依存パッケージは要らない（Node 22 の `fetch` だけで動く）

操作の種類（`kind`）の主なもの:

| kind | 意味 |
|---|---|
| `char.add` / `char.edit` / `char.move` / `char.delete` | 文字の枠の追加・修正・移動・削除 |
| `kao.add` / `kao.edit` / `kao.reject` / `kao.delete` | 領域（花押・建築要素など）の追加・修正・却下・削除 |
| `canvas.submit` | 画像 1 枚の作業を終えて点検に回した |
| `canvas.approve` / `canvas.unapprove` | 点検で承認した / 承認を取り消した |
| `canvas.status` | 画像の状態を手で変えた |

## 2. 手動でバックアップを取る

日次の自動バックアップ（`backup-turso.yml`、03:20 JST。公開リポジトリには含めず、非公開のリポジトリで動かしている）が止まったときに行う。
GitHub Actions の無料枠を超えると、ジョブは始まる前に止まる（3 秒ほどで failure になる）。

まず、動いているかを確かめる。

```zsh
gh run list --workflow backup-turso.yml -L 5
```

止まっていたら、同じダンプを手元で取る。`TURSO_DATABASE_URL` の値は `turso db show anno-studio --url` で出る。
トークンは読み取り専用のもの（[BACKUP.md](BACKUP.md) の `TURSO_BACKUP_TOKEN` と同じ）を使う。

```zsh
cd web
npm ci --ignore-scripts
export TURSO_DATABASE_URL='libsql://<データベース>.turso.io'
TURSO_AUTH_TOKEN="$(op read 'op://Personal/Turso anno-studio backup read-only/credential' | tr -d '\n')" node scripts/turso-dump.mjs > <保存先>/shiryo-studio-$(date -u +%Y%m%dT%H%M%SZ).sql
```

- **保存先はこのリポジトリの外にする。** ダンプには史料名・画像 URL・利用者名が入る（[BACKUP.md](BACKUP.md) の L3）
- 実行すると、表ごとの行数が画面に出る。`chars` と `kaos` が前回より大きく減っていないかを見る
- 中身を確かめるときは、空の SQLite に流し込む: `sqlite3 /tmp/check.db < <ダンプ>`
- 終わったら `gzip -9 <ダンプ>` で圧縮する
