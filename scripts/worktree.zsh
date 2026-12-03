#!/usr/bin/env zsh
#
# 1 エージェント = 1 worktree = 1 ブランチ に分ける。
#
# 同じチェックアウトを複数のエージェントで共有すると、(a) 互いの未コミット編集が
# 混ざる、(b) 生成物 (node_modules・public/workers・.wrangler/state) の再生成が衝突する、
# (c) 片方が commit しようとした瞬間にもう片方の書きかけを巻き込む、で壊れる。
#
#   ./scripts/worktree.zsh add <topic>      作って、依存・DB・ポートまで整える
#   ./scripts/worktree.zsh list             一覧（割り当てポート付き）
#   ./scripts/worktree.zsh remove <topic>   片付ける
#
# 割り当て:
#   ポート  3011 から順に空きを取り、.env.local に SHIRYO_PORT として書く。
#           追跡ファイルは書き換えない（worktree を汚さないため）。
#           OAuth のリダイレクト URI はポートまで一致する必要があるので、
#           使うポートを Google 側にも登録しておくこと (下の注記)。
#   DB      worktree ごとに .wrangler/state が分かれる（＝空の D1）。
#           作成時にマイグレーションまで流す。
#   画像プロキシ  1 つを全 worktree で共用してよい（状態を持たないため）。
#           8788 で起動しておけば、各 worktree の .env.local が同じものを指す。

set -euo pipefail

ROOT="${0:A:h}/.."
cd "$ROOT"
ROOT="$PWD"
REPO_NAME="${ROOT:t}"
PORT_FROM=3011
PORT_TO=3019

usage() {
  print -u2 "使い方: ./scripts/worktree.zsh {add|list|remove} <topic>"
  exit 1
}

port_in_use() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

# 既に他の worktree が .env.local に焼いたポートも「使用中」とみなす。
# (起動していない worktree のポートを別の worktree に配ってしまわないように)
port_claimed() {
  local p="$1"
  git worktree list --porcelain 2>/dev/null | awk '/^worktree /{print $2}' | while read -r wt; do
    [[ -f "$wt/web/.env.local" ]] || continue
    grep -q "^SHIRYO_PORT=${p}$" "$wt/web/.env.local" 2>/dev/null && return 0
  done
  return 1
}

pick_port() {
  local p
  for p in {$PORT_FROM..$PORT_TO}; do
    if ! port_in_use "$p" && ! port_claimed "$p"; then
      print "$p"
      return 0
    fi
  done
  print -u2 "空きポートがありません (${PORT_FROM}-${PORT_TO})。使い終わった worktree を remove してください。"
  exit 1
}

cmd_add() {
  local topic="${1:-}"
  [[ -n "$topic" ]] || usage
  local dir="${ROOT:h}/${REPO_NAME}-${topic}"

  if [[ -e "$dir" ]]; then
    print -u2 "既にあります: $dir"
    exit 1
  fi
  # worktree は HEAD から切られるので、**未コミットの変更は新しい側に入らない**。
  # 気づかずに進めると、後で「あるはずの変更が無い」「マージが割れる」になる。
  # 別のエージェントが編集中のこともあるので、既定では止めて確認させる。
  if [[ -n "$(git status --porcelain)" ]]; then
    print -u2 "未コミットの変更があります。これらは新しい worktree には入りません:"
    git status --short >&2
    if [[ "${ALLOW_DIRTY:-}" != "1" ]]; then
      print -u2 ""
      print -u2 "先に commit するか、承知のうえなら ALLOW_DIRTY=1 を付けて実行してください。"
      print -u2 "  (他のエージェントが編集中の変更を巻き込まないための確認です)"
      exit 1
    fi
    print -u2 "ALLOW_DIRTY=1 のため続行します。"
  fi

  local port; port="$(pick_port)"
  print -P "%F{cyan}▶ worktree を作成: ${dir} (ブランチ ${topic}, ポート ${port})%f"
  git worktree add "$dir" -b "$topic"

  # .env.local は gitignore 済みなので引き継がれない。複製してポートを足す。
  # **追跡ファイルは一切書き換えない** — worktree が汚れると remove できなくなるし、
  # ポートの差分が main に混ざる事故にもなる。ポートは package.json の
  # `-p ${SHIRYO_PORT:-3001}` が .env.local 側から拾う。
  if [[ -f "$ROOT/web/.env.local" ]]; then
    grep -v '^SHIRYO_PORT=' "$ROOT/web/.env.local" > "$dir/web/.env.local"
    print "SHIRYO_PORT=${port}" >> "$dir/web/.env.local"
    chmod 600 "$dir/web/.env.local"
    print "  .env.local を複製し SHIRYO_PORT=${port} を設定 (秘密は op:// 参照のまま)"
  else
    print -u2 "  警告: web/.env.local がありません。手で用意してください。"
  fi

  cd "$dir/web"

  print -P "%F{cyan}▶ 依存をインストール (worktree ごとに必要)%f"
  npm ci --no-audit --no-fund

  print -P "%F{cyan}▶ ローカル D1 を作成してマイグレーション%f"
  npm run --silent db:local

  cd "$ROOT"
  print
  print -P "%F{green}できました%f"
  print "  cd $dir/web && npm run dev    # http://localhost:${port}"
  print
  print "  注意: ログインを使うなら、Google の OAuth クライアントに"
  print "        http://localhost:${port}/api/auth/callback/google を登録しておくこと。"
  print "        型チェックとテストだけなら登録は不要。"
}

cmd_list() {
  # zsh では `local x y` を宣言だけで使うと変数一覧が出てしまうので使わない。
  git worktree list --porcelain | awk '/^worktree /{print $2}' | while read -r wt; do
    # set -e + pipefail の下では grep の空振り(終了 1)でここが打ち切られる。
    # 「見つからない」は正常なので必ず握りつぶす。
    br="$(git -C "$wt" branch --show-current 2>/dev/null || print '?')"
    port="$(grep -h '^SHIRYO_PORT=' "$wt/web/.env.local" 2>/dev/null | tail -1 | cut -d= -f2 || true)"
    printf "  %-54s %-16s port=%s\n" "$wt" "$br" "${port:-?}"
  done
}

cmd_remove() {
  local topic="${1:-}"
  [[ -n "$topic" ]] || usage
  local dir="${ROOT:h}/${REPO_NAME}-${topic}"
  if [[ -n "$(git -C "$dir" status --porcelain 2>/dev/null)" ]]; then
    print -u2 "未コミットの変更が残っています: $dir"
    git -C "$dir" status --short >&2
    print -u2 "取り込むか捨てるか決めてから、もう一度実行してください。"
    exit 1
  fi
  git worktree remove "$dir"
  print "削除しました: $dir （ブランチ ${topic} は残っています）"
}

case "${1:-}" in
  add)    shift; cmd_add "$@" ;;
  list)   cmd_list ;;
  remove) shift; cmd_remove "$@" ;;
  *)      usage ;;
esac
