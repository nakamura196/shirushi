#!/usr/bin/env zsh
#
# 注記スタジオ (Anno Studio) を Cloudflare へ初めて配備する手順を、1 本のスクリプトにしたもの。
#
# ## なぜスクリプトなのか
#
# **1 回しか実行しないが、再現性が重要**な操作だから。手順が 5 つあり、しかも
# `wrangler d1 create` が出す id を別ファイル (wrangler.jsonc) へ転記する、という
# 一番飛ばしやすい形をしている。順序を間違えると、動いていないことに気づくのが
# 「画像を 1 枚も登録できない」ような遠い場所になる。
#
# 秘密情報は **`read -s` の非表示入力**で受け、変数は最後に必ず `unset` する
# (チャットログ・シェル履歴・端末のスクロールバックに残さないため)。
#
# ## 前提
#
#   - wrangler にログイン済み  (`npx wrangler login`)
#   - Cloudflare アカウントと、カスタムドメインを使うならそのゾーン
#   - Google OAuth のクライアントを作成済み (作り方は README「OAuth」の節)
#
# ## 使い方
#
#   ./scripts/setup/deploy.zsh            全部を順に
#   ./scripts/setup/deploy.zsh --step 3   3 番から
#   ./scripts/setup/deploy.zsh --dry-run  何をするかだけ出す
#
# 途中で失敗したら、直したうえで同じ番号から再開してよい (各手順は冪等)。

set -euo pipefail

cd "${0:A:h}/../.."
ROOT="$PWD"

DRY=0
FROM=1
while (( $# )); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --step) FROM="$2"; shift ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) print -u2 "不明な引数: $1"; exit 2 ;;
  esac
  shift
done

step() {
  local n="$1" title="$2"
  (( n < FROM )) && return 1
  print -P "\n%F{cyan}▶ ${n}. ${title}%f"
  return 0
}

run() {
  if (( DRY )); then
    print -P "  %F{yellow}(dry-run)%f $*"
  else
    print -P "  %F{240}\$ $*%f"
    "$@"
  fi
}

# --- 1. D1 を作り、id を wrangler.jsonc に入れる ------------------------------
#
# **ここが一番飛ばしやすい。** `wrangler d1 create` は id を標準出力に出すだけで、
# 設定ファイルには書いてくれない。転記を忘れると、配備は成功するのに DB に触る
# 画面が全部落ちる (プレースホルダの id を引きに行くため)。
if step 1 "D1 データベースを作る"; then
  cd "$ROOT/web"
  if grep -q '00000000-0000-0000-0000-000000000000' wrangler.jsonc 2>/dev/null; then
    print "  wrangler.jsonc の database_id がプレースホルダのままです。"
    print "  次を実行し、出力された database_id を wrangler.jsonc に貼ってください:"
    print -P "    %F{yellow}npx wrangler d1 create shiryo-studio%f"
    if (( ! DRY )); then
      print ""
      read 'ANS?  いま作成しますか (y/N): '
      [[ "$ANS" == [yY]* ]] && npx wrangler d1 create shiryo-studio
      print ""
      print "  出力の database_id を web/wrangler.jsonc に貼ってから、"
      print "  ./scripts/setup/deploy.zsh --step 2 で続けてください。"
      exit 0
    fi
  else
    print "  database_id は設定済み。何もしません。"
  fi
fi

# --- 2. 秘密情報を入れる ------------------------------------------------------
#
# 値は **非表示入力** で受け、`wrangler secret put` に stdin で渡す。
# コマンドライン引数で渡すとシェル履歴に残る。
if step 2 "secret を入れる (セッション鍵 / OAuth クライアントシークレット)"; then
  cd "$ROOT/web"
  if (( DRY )); then
    print -P "  %F{yellow}(dry-run)%f wrangler secret put SHIRYO_SESSION_SECRET / SHIRYO_GOOGLE_CLIENT_SECRET"
  else
    print "  セッション鍵は 32 バイトのランダムで生成できます。空 Enter で自動生成します。"
    read -s 'SESSION_SECRET?  SHIRYO_SESSION_SECRET (非表示): '
    print ""
    if [[ -z "$SESSION_SECRET" ]]; then
      SESSION_SECRET="$(openssl rand -base64 32)"
      print "  自動生成しました (値は表示しません)。"
    fi
    print -n "$SESSION_SECRET" | npx wrangler secret put SHIRYO_SESSION_SECRET

    read -s 'CLIENT_SECRET?  SHIRYO_GOOGLE_CLIENT_SECRET (非表示): '
    print ""
    print -n "$CLIENT_SECRET" | npx wrangler secret put SHIRYO_GOOGLE_CLIENT_SECRET

    # 値をこの先に残さない。
    unset SESSION_SECRET CLIENT_SECRET
  fi
fi

# --- 3. 画像プロキシを配備する ------------------------------------------------
#
# **本体より先に配備する。** 本体のビルドは NEXT_PUBLIC_IMAGE_PROXY_BASE を
# 焼き込むので、プロキシの URL が決まっていないと「プロキシ未設定の本体」が
# できあがる。CORS を返さない配信元の画像は 1 枚も登録できなくなる。
if step 3 "画像 CORS プロキシを配備する"; then
  cd "$ROOT/workers/img-proxy"
  if grep -q '<' wrangler.jsonc 2>/dev/null; then
    print -P "  %F{red}wrangler.jsonc に未設定の <...> が残っています。ALLOWED_HOSTS を埋めてください。%f"
    exit 1
  fi
  run npm ci
  run npm run deploy
  print ""
  print "  出力された workers.dev の URL を、次の 2 か所に書いてください:"
  print "    web/.env.production   NEXT_PUBLIC_IMAGE_PROXY_BASE  ← ビルド時に焼き込まれる"
  print "    web/wrangler.jsonc    vars.NEXT_PUBLIC_IMAGE_PROXY_BASE  ← 見渡すための控え"
fi

# --- 4. マイグレーションを流す ------------------------------------------------
if step 4 "D1 のマイグレーションを流す"; then
  cd "$ROOT/web"
  run npm ci
  run npm run db:remote
fi

# --- 5. 本体を配備する --------------------------------------------------------
#
# The production app is the Vite SPA plus the Hono API Worker (workers/api), the same steps as
# .github/workflows/deploy.yml. The old Next.js → Worker build (OpenNext, `deploy:cf`) was removed.
# Note: steps 1–4 still assume D1; production now uses Turso (docs/TURSO.md).
if step 5 "本体 (SPA + API Worker) を配備する"; then
  cd "$ROOT/web"
  run npm ci
  run npm run spa:build
  cd "$ROOT/workers/api"
  run npm ci
  run npx wrangler deploy --config wrangler.studio.jsonc --var "SHIRYO_BUILD:$(git rev-parse HEAD)"
fi

print -P "\n%F{green}完了。%f 最後に次を確かめてください:"
print "  1. ブラウザで開いてログインできる (OAuth のリダイレクト URI が登録済みか)"
print "  2. コマを 1 枚登録して画像が表示される (プロキシが効いているか)"
print "  3. 文字検出が走る (モデルの配信元に到達できるか)"
