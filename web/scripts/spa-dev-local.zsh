#!/usr/bin/env zsh
# Local stack for checking the SPA in a browser (stage 1, step D). Nothing here touches production.
#
#   zsh scripts/spa-dev-local.zsh <backup.sql.gz>
#
# What it does:
#   1. restores the backup into .spa-dev/local.db (sqlite3) and serves it with `turso dev` on :8089
#   2. brings it to the current migrations (scripts/turso-migrate.mjs); migrations whose changes are already
#      in the dump but missing from `_migrations` are recorded as applied
#   3. starts workers/api (`wrangler dev`, :8787) on that database with a random session secret
#   4. writes .spa-dev/cookie: a session token for the first project owner, signed with that secret
#
# Then, in another terminal: `npx vite --host 127.0.0.1` and open http://127.0.0.1:5173.
# Set the cookie in the browser console: document.cookie = "shiryo_session=<.spa-dev/cookie>; path=/"
# Use 127.0.0.1, not localhost: a `localhost` cookie from `next dev` (HttpOnly) would win over it.
# Stop with Ctrl-C (stops wrangler and turso dev).
set -euo pipefail

BACKUP=${1:?usage: spa-dev-local.zsh <backup.sql.gz>}
WEB=${0:A:h:h}
DIR=$WEB/.spa-dev
mkdir -p $DIR
rm -f $DIR/local.db
gzcat $BACKUP | sqlite3 $DIR/local.db

turso dev --db-file $DIR/local.db --port 8089 >$DIR/turso.log 2>&1 &
TURSO_PID=$!
trap 'kill $TURSO_PID 2>/dev/null' EXIT
i=0; while ! curl -s -o /dev/null http://127.0.0.1:8089/health && [ $i -lt 20 ]; do sleep 1; i=$((i+1)); done

cd $WEB
for n in {1..20}; do
  out=$(TURSO_DATABASE_URL=http://127.0.0.1:8089 node scripts/turso-migrate.mjs 2>&1) && { print -- "$out" | tail -1; break; }
  f=$(print -- "$out" | grep -oE '[0-9]{4}_[a-z0-9_]+\.sql' | head -1)
  print -- "$out" | grep -qE 'duplicate column|already exists' || { print -- "$out"; exit 1; }
  print "already in the dump: $f"
  sqlite3 $DIR/local.db "INSERT INTO _migrations VALUES('$f','spa-dev-local')"
done

SECRET=$(openssl rand -hex 24)
OWNER=$(sqlite3 $DIR/local.db "SELECT user_id FROM project_members WHERE role='owner' LIMIT 1")
SV=$(sqlite3 $DIR/local.db "SELECT session_version FROM users WHERE id='$OWNER'")
SHIRYO_SESSION_SECRET=$SECRET node --experimental-strip-types -e "import('./src/auth/session-token.ts').then(m=>process.stdout.write(m.signSession({userId:'$OWNER',sessionVersion:${SV:-0}})))" 2>/dev/null >$DIR/cookie
print "session cookie for $OWNER in $DIR/cookie"

cd $WEB/../workers/api
npx wrangler dev --port 8787 --var "TURSO_DATABASE_URL:http://127.0.0.1:8089" --var "SHIRYO_SESSION_SECRET:$SECRET"
unset SECRET
