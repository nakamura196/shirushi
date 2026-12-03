#!/usr/bin/env zsh
# 本番の Turso (anno-studio) に、migration を流す・既存のコマを埋めるためのラッパ。
#
# 前提: turso CLI にログイン済み (`turso auth login`)。この worktree で `npm ci` 済み。
# 使い方 (web/ で):
#   zsh scripts/turso-prod.zsh migrate            … migrations/*.sql の未適用分を流す
#   zsh scripts/turso-prod.zsh backfill-iiif      … 既存のコマに IIIF の原寸を埋める (試し運転)
#   zsh scripts/turso-prod.zsh backfill-iiif --apply
#
# 1 日限りのトークンをその場で作り、終わったら変数を消す。トークンはファイルにも画面にも出さない。
set -euo pipefail

DB=anno-studio
cmd=${1:-}
shift || true
case $cmd in
  migrate) script=scripts/turso-migrate.mjs ;;
  backfill-iiif) script=scripts/backfill-iiif-size.mjs ;;
  *) print -u2 "使い方: zsh scripts/turso-prod.zsh <migrate|backfill-iiif> [--apply]"; exit 2 ;;
esac

cd ${0:A:h}/..
print "対象: Turso の $DB（本番）"
print "実行: node $script $*"
read 'ans?よろしいですか [y/N] '
[[ $ans == y ]] || { print "やめました。"; exit 1; }

export TURSO_DATABASE_URL=$(turso db show $DB --url)
export TURSO_AUTH_TOKEN=$(turso db tokens create $DB --expiration 1d)
node $script "$@"
unset TURSO_AUTH_TOKEN TURSO_DATABASE_URL
