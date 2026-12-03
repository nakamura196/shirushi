# バックアップと復旧

> **公開リポジトリについて:** この頁は作者が運用している配備の記録。文中の定期バックアップ `backup-turso.yml` は
> 非公開のリポジトリで動かしていて、このリポジトリには含めていない。自分の配備での取り方は
> [DEPLOYMENT.md](DEPLOYMENT.md#backups) の「Backups」（英語）。

**画像を保存しない設計なので、データベースが校訂結果の唯一の正本。**
2026-10 から本番のデータは Turso にある（アプリは Cloudflare Workers。docs/TURSO.md）。**正本は Turso**、Cloudflare の D1 は移した時点のまま止まっている。 中に入っているのは
「人が矩形と読みを直した結果」＝やり直しの効かない労働で、失うと同じ作業をもう一度
人手でやる以外に取り戻す方法が無い（画像は配信元から取り直せるが、校訂は再現できない）。

| 層 | 手段 | 守る対象 | 保持 | RPO |
|---|---|---|---|---|
| L1 | Turso の巻き戻し（プラン次第） | 誤操作・不正なマイグレーション・アプリの不具合 | **未確認** | — |
| L2 | **日次の論理エクスポート**（`.github/workflows/backup-turso.yml`） | 30 日を超える保管 | artifact 30 日 | 24 時間 |
| L3 | **Turso の外への複製**（private リポジトリ `nakamura196/shiryo-studio-backups`） | Turso のアカウント全損・請求失効 | 無期限（git 履歴） | 1 週間 |

## L1: D1 Time Travel（Cloudflare 版のときだけ）

Turso 側の巻き戻しの保持期間は、使っているプランで確かめてから、ここに書く。以下は Cloudflare 版に戻したときのもの。

常時オンの PITR。過去の任意の「分」に戻せる。

```sh
npx wrangler d1 time-travel info shiryo-studio --remote
npx wrangler d1 time-travel restore shiryo-studio --remote --timestamp "2026-07-27T00:00:00Z"
```

**復元は破壊的**（その場で上書き）なので、実行前に必ず L2 のエクスポートを取ること。

## L2: 日次の論理エクスポート

`backup-turso.yml` が毎日 03:20 JST に `web/scripts/turso-dump.mjs` でダンプを取り、gzip して
Actions の artifact に 30 日置く（1 回 約 15MB。90 日だと無料枠の保存容量を超えるため 2026-11-29 に縮めた）。
失敗したら Issue「バックアップ（backup-turso）が失敗しました」を立てる（Run failed のメールが届かなかったため）。ダンプは SQLite にそのまま流せる形（`sqlite3 .dump` と同じ並び）。

**ダンプの中身を見ずに保管しない。** 空のダンプを 90 日ためても復元できないので、
workflow は `chars` / `kaos` / `canvases` / `sources` / `projects` の表があり、
SQLite に流し込めて、`chars` が空でないことを確かめてから保管する（件数だけ出し、中身は出さない）。

必要な secret:

- `TURSO_DATABASE_URL` — `libsql://...` のアドレス
- `TURSO_BACKUP_TOKEN` — **読み取り専用**のトークン（`turso db tokens create <db> --read-only`）。
  アプリ用の読み書きできるトークンとは分ける。漏れてもデータを書き換えられない

手元でも同じものが取れる:

```sh
cd web
op run --env-file=.env.local -- node scripts/turso-dump.mjs > shiryo-$(date -u +%Y%m%dT%H%M%SZ).sql
```

2026-10-07 まで動いていた `backup-d1.yml`（D1 の `wrangler d1 export`）は外した。
本番を Turso に移したあとも D1 を取り続け、古いデータのまま「成功」していたため。

## L3: Turso の外への複製 — private リポジトリ（2026-11-30 から）

`backup-turso.yml` が毎週日曜（UTC）と手動実行のときに、その回のダンプを private リポジトリ
`nakamura196/shiryo-studio-backups` の `<年>/` に commit する。

- **このリポジトリには置かない。** OSS 公開を予定していて、ダンプには史料名・画像 URL・利用者名が入る
- 書き込みは deploy key（`BACKUP_REPO_DEPLOY_KEY`）で行う。鍵はそのリポジトリにしか書けない。秘密鍵は secret にだけあり、手元には残していない
- 毎日でなく毎週にしたのは容量のため。gzip は差分で縮まないので、毎日だと 1 年で約 5GB になる（1 回 約 15MB）。直近 30 日は L2 の毎日分がある
- 守れないもの: GitHub のアカウントを失ったとき。R2 や手元への複製（以前の案 b・c）は未設定

## 復元

```sh
gunzip shiryo-studio-YYYYMMDDTHHMMSSZ.sql.gz

# Turso へ戻すとき: まず検証用のデータベースを作って流す（本番をいきなり上書きしない）
turso db create shiryo-restore-test
turso db shell shiryo-restore-test < shiryo-studio-YYYYMMDDTHHMMSSZ.sql

# 以下は Cloudflare 版（D1）へ戻すとき

npx wrangler d1 create shiryo-restore-test
npx wrangler d1 execute shiryo-restore-test --remote --file shiryo-studio-YYYYMMDDTHHMMSSZ.sql

# 問題なければ本番へ（直前に L2 を取ってから）
npx wrangler d1 execute shiryo-studio --remote --file shiryo-studio-YYYYMMDDTHHMMSSZ.sql
```

手元だけで素早く中身を確かめたい時は SQLite に流せば足りる:

```sh
sqlite3 /tmp/check.db < shiryo-studio-YYYYMMDDTHHMMSSZ.sql
sqlite3 /tmp/check.db "SELECT COUNT(*) FROM kaos"
```

## 運用上の約束

- **復元を定期的に試す。** 復元したことのないバックアップは「バックアップ」ではなく「願望」。
  四半期に一度、上の手順を通す
- **プランを把握しておく。** Time Travel の保持は有料 30 日 / 無料 7 日。無料のままなら
  L2 が 7 日より先を丸ごと引き受けることになる
- **バックアップ用のトークンとアプリ用のトークンを分ける。** 片方が漏れた時に
  「本番を壊され、かつバックアップも消される」が同時に起きないように

## 実測（2026-07-28）

花押 419 件・393 コマを入れた時点で、ダンプは **718 KB / INSERT 1,346 文**。
空の SQLite に流し込んで、`sources` 123 / `canvases` 393 / `kaos` 419、
うち生成 AI の判定が 67 件残ることを確認済み。
