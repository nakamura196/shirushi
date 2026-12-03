#!/usr/bin/env zsh
# 本番の Turso (anno-studio) に、未適用の migration を流す。中身は scripts/turso-migrate.mjs (_migrations 表で流した分を覚える)。
#
# 前提: Turso のコマンドにログイン済みであること（turso auth login）。
# 使い方: 流したい migration があるチェックアウトで
#   zsh web/scripts/turso-migrate-prod.zsh [データベース名]    （省略すると anno-studio）
#
# 有効期限 1 日のトークンをこの実行の間だけ作る。画面にもファイルにも出さない。
set -euo pipefail

DB="${1:-anno-studio}"
cd "${0:A:h}/.."

export TURSO_DATABASE_URL="$(turso db show "$DB" --url)"
print "流す先: $TURSO_DATABASE_URL"
print "このフォルダの最新の migration: $(ls migrations/*.sql | tail -1)"
# 入力できない場所（Claude Code の `!` など）では read が失敗する。黙って終わらないようにする。
read 'ANS?未適用の分をすべて流します。よければ y: ' || ANS=''
[[ "$ANS" == y ]] || { print -u2 '中止しました（y の入力がありません）。Claude Code の ! から実行するときは、先頭に echo y | を付けてください。'; exit 1; }

export TURSO_AUTH_TOKEN="$(turso db tokens create "$DB" --expiration 1d)"
npm run db:turso
unset TURSO_AUTH_TOKEN TURSO_DATABASE_URL
