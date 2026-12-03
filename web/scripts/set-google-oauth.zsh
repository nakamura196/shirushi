#!/usr/bin/env zsh
#
# Google OAuth のクライアント ID / シークレットを .env.local に書き込む。
#
# 前提:
#   - Google Cloud コンソールで「OAuth クライアント ID」(種類: ウェブアプリケーション) を
#     作成済みであること
#   - 承認済みのリダイレクト URI に次を登録済みであること
#       http://localhost:3001/api/auth/callback/google
#
# 使い方:
#   cd web && ./scripts/set-google-oauth.zsh
#
# 何をするか:
#   - クライアント ID を対話で受け取る (公開情報なので表示する)
#   - クライアントシークレットを **非表示** で受け取る (画面にもシェル履歴にも残さない)
#   - .env.local の該当行だけを書き換える (他の値は保つ)
#   - 変数は最後に unset する
#
# シークレットをコマンドライン引数で渡さないこと。履歴に残る。

set -euo pipefail

cd "${0:A:h}/.."   # web/ へ

ENV_FILE=".env.local"

if [[ ! -f "$ENV_FILE" ]]; then
  print -u2 "$ENV_FILE がありません。先に .env.example をコピーしてください。"
  exit 1
fi

print "リダイレクト URI に次を登録しておいてください:"
print "  http://localhost:3001/api/auth/callback/google"
print ""

read 'CLIENT_ID?クライアント ID: '
if [[ -z "$CLIENT_ID" ]]; then
  print -u2 "クライアント ID が空です。中止します。"
  exit 1
fi

read -s 'CLIENT_SECRET?クライアントシークレット (入力は表示されません): '
print ""
if [[ -z "$CLIENT_SECRET" ]]; then
  print -u2 "クライアントシークレットが空です。中止します。"
  unset CLIENT_ID
  exit 1
fi

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# 該当の 2 行だけを差し替える。sed に値を渡すと履歴やプロセス一覧に出るため awk の変数経由にする。
awk -v id="$CLIENT_ID" -v secret="$CLIENT_SECRET" '
  /^SHIRYO_GOOGLE_CLIENT_ID=/     { print "SHIRYO_GOOGLE_CLIENT_ID=" id; next }
  /^SHIRYO_GOOGLE_CLIENT_SECRET=/ { print "SHIRYO_GOOGLE_CLIENT_SECRET=" secret; next }
  { print }
' "$ENV_FILE" > "$TMP"

mv "$TMP" "$ENV_FILE"
chmod 600 "$ENV_FILE"

unset CLIENT_ID CLIENT_SECRET

print ""
print "$ENV_FILE を更新しました:"
awk -F= '/^SHIRYO_GOOGLE/ {
  printf "  %-35s %s\n", $1, (length($2) ? "(設定済み " length($2) " 文字)" : "(空)")
}' "$ENV_FILE"
print ""
print "開発サーバを再起動してください (Ctrl-C のあと npm run dev)。"
print "その後 http://localhost:3001/api/auth/google/start を開くと Google に飛びます。"
