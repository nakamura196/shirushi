#!/usr/bin/env zsh
# Staging for stage 1 (docs/design/vite-spa-migration.md, step G). Production is not touched.
#
#   zsh scripts/staging.zsh setup    # copy prod Turso → anno-studio-staging, secrets, deploy shiryo-studio-staging
#   zsh scripts/staging.zsh deploy   # rebuild the SPA and redeploy the staging Worker
#   zsh scripts/staging.zsh cookie   # print a session token for the first project owner (staging secret)
#   zsh scripts/staging.zsh refresh  # recreate anno-studio-staging from production now (drops staging writes)
#
# The staging session secret lives in 1Password (item below); nothing secret is written to disk.
set -euo pipefail

WEB=${0:A:h:h}
API=$WEB/../workers/api
DB=anno-studio-staging
PROD_DB=anno-studio
OP_ITEM="shiryo-studio staging session secret"

copy_db() {
  turso db show $DB >/dev/null 2>&1 && turso db destroy $DB --yes
  turso db create $DB --from-db $PROD_DB
}

put_secrets() {
  cd $API
  turso db show $DB --url | tr -d '\n' | npx wrangler secret put TURSO_DATABASE_URL --config wrangler.staging.jsonc
  turso db tokens create $DB | tr -d '\n' | npx wrangler secret put TURSO_AUTH_TOKEN --config wrangler.staging.jsonc
  if ! op item get "$OP_ITEM" --vault Personal >/dev/null 2>&1; then
    op item create --category="API Credential" --vault=Personal --title="$OP_ITEM" "session_secret[concealed]=$(openssl rand -hex 32)" >/dev/null
  fi
  op read -n "op://Personal/$OP_ITEM/session_secret" | npx wrangler secret put SHIRYO_SESSION_SECRET --config wrangler.staging.jsonc
}

deploy() {
  (cd $WEB && npm run spa:build >/dev/null)
  cd $API && npx wrangler deploy --config wrangler.staging.jsonc
}

case ${1:-} in
  setup)
    copy_db
    deploy   # creates the Worker so that secrets can be put on it
    put_secrets
    ;;
  deploy) deploy ;;
  refresh) copy_db; put_secrets ;;
  cookie)
    OWNER=$(turso db shell $DB "SELECT user_id FROM project_members WHERE role='owner' LIMIT 1" | tail -1 | tr -d ' ')
    cd $WEB
    SHIRYO_SESSION_SECRET=$(op read -n "op://Personal/$OP_ITEM/session_secret") node --experimental-strip-types -e "import('./src/auth/session-token.ts').then(m=>process.stdout.write(m.signSession({userId:'$OWNER',sessionVersion:0})))" 2>/dev/null
    ;;
  *) print "usage: staging.zsh setup|deploy|cookie|refresh"; exit 1 ;;
esac
