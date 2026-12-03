#!/usr/bin/env zsh
# サイト全体の管理者 (administrator) を付ける / 外す。
#
# 前提:
#   - 本番 D1 (shiryo-studio) に migrations/0012_admin.sql が当たっていること
#     (未適用ならこのスクリプトが先に適用する)
#   - 対象の人が一度 Google でログイン済みであること (users に行があること)
#   - wrangler がログイン済みであること
#
# 使い方:
#   zsh scripts/setup/set-admin.zsh <メールアドレス>           # 付ける
#   zsh scripts/setup/set-admin.zsh <メールアドレス> --remove  # 外す
#
# 管理者は全プロジェクトを「閲覧だけ」できる。編集はできない。
set -euo pipefail

EMAIL="${1:-}"
FLAG=1
[[ "${2:-}" == "--remove" ]] && FLAG=0
if [[ -z "$EMAIL" ]]; then
  print -u2 "使い方: zsh scripts/setup/set-admin.zsh <メールアドレス> [--remove]"
  exit 1
fi
if [[ ! "$EMAIL" =~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$' ]]; then
  print -u2 "メールアドレスの形になっていません: $EMAIL"
  exit 1
fi

cd "${0:A:h}/../../web"

print "== 1. migration を適用 (済みなら何もしない)"
npx wrangler d1 migrations apply shiryo-studio --remote

print "== 2. users.is_admin = $FLAG を書く"
npx wrangler d1 execute shiryo-studio --remote --command "UPDATE users SET is_admin = $FLAG WHERE email = lower('$EMAIL')"

print "== 3. 現在の管理者"
npx wrangler d1 execute shiryo-studio --remote --command "SELECT email, name FROM users WHERE is_admin = 1"
