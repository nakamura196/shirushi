#!/usr/bin/env zsh
# 変更を出す前に通す確認。CI (.github/workflows/ci.yml) と同じものをローカルで回す。
#
# 前提: web/ で npm ci 済み、python3 が入っていること
# 使い方:
#   ./scripts/check.zsh          型・テスト・lint・共有ベクタ (速い方だけ)
#   ./scripts/check.zsh --build  上に next build を足す (最後に 1 回でよい)
#
# **複数人 (複数エージェント) が同じ作業ツリーを触る**ので、共有ファイル
# (storage/types.ts, d1.ts, messages/*, openapi-spec.ts) を編集したら必ず全部通すこと。
# 契約だけ変えて実装に波及していない状態は typecheck でしか捕まらない。

set -euo pipefail

cd "${0:A:h}/.."
ROOT="$PWD"
FAILED=()

run() {
  local name="$1"; shift
  print -P "%F{cyan}▶ ${name}%f"
  if "$@"; then
    print -P "%F{green}✓ ${name}%f"
  else
    print -P "%F{red}✗ ${name}%f"
    FAILED+=("$name")
  fi
}

cd "$ROOT/web"
run "web: typecheck" npm run --silent typecheck
run "web: test" npm test --silent
run "web: lint" npm run --silent lint

cd "$ROOT/cli"
run "cli: pytest" python3 -m pytest -q

cd "$ROOT"
run "契約: マイグレーションの連番" python3 scripts/check_migrations.py

if [[ "${1:-}" == "--build" ]]; then
  cd "$ROOT/web"
  run "web: build" npm run --silent build
fi

print
if (( ${#FAILED} )); then
  print -P "%F{red}失敗: ${(j:, :)FAILED}%f"
  exit 1
fi
print -P "%F{green}すべて通りました%f"
