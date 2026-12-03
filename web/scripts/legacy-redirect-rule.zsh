#!/usr/bin/env zsh
# Legacy host redirect as a Cloudflare zone rule (Single Redirect), for the SPA version of the Worker.
# Plan: docs/design/vite-spa-migration.md, decision 1 and step E.
#
# Why: today the Next middleware sends every request on shiryo-studio.ldas.jp to the same path and query on
# anno-studio.ldas.jp (308). After the switch, page loads no longer run the Worker, so nothing would redirect
# them. A zone rule does it before any Worker or static file, for free, and costs no Worker requests.
# The rule gives the same answer as the middleware does now, so it can be created before the switch.
#
# Prerequisites: a Cloudflare API token with "Zone | Single Redirect: Edit" (or "Zone | Dynamic Redirect: Edit")
# on ldas.jp, in 1Password. Check first: zsh ~/git/tools/cloudflare/audit-tokens.zsh --zone ldas.jp
#
# Usage:
#   zsh web/scripts/legacy-redirect-rule.zsh '<1Password item title>'           # show what it would do
#   zsh web/scripts/legacy-redirect-rule.zsh '<1Password item title>' --apply   # create the rule
# The token is read with `op item get <title> --fields credential --reveal` (works with parentheses in the title).
#
# Idempotent: a rule with the same ref is updated, not added twice. Remove it in the dashboard
# (Rules → Redirect Rules) or by its id if needed.

set -euo pipefail

ZONE_NAME=ldas.jp
# 2026-11-16: renamed to Shirushi. Both old hosts go straight to shirushi.ldas.jp (one hop, no chain).
# The ref is kept so the existing rule (shiryo-studio → anno-studio) is replaced in place, not duplicated.
FROM_HOSTS=(anno-studio.ldas.jp shiryo-studio.ldas.jp)
TO_ORIGIN=https://shirushi.ldas.jp
REF=anno-studio-legacy-host

if [[ $# -lt 1 ]]; then
  print -u2 "usage: $0 '<1Password item title>' [--apply]"
  exit 2
fi
ITEM=$1
APPLY=${2:-}

TOKEN=$(op item get "$ITEM" --fields credential --reveal)
API=https://api.cloudflare.com/client/v4
auth=(-H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json")

ZONE_ID=$(curl -sf "${auth[@]}" "$API/zones?name=$ZONE_NAME" | jq -r '.result[0].id')
[[ -n $ZONE_ID && $ZONE_ID != null ]] || { print -u2 "zone $ZONE_NAME not visible with this token"; exit 1; }

HOST_SET=$(printf '"%s" ' "${FROM_HOSTS[@]}")
RULE=$(jq -n --arg hosts "${HOST_SET% }" --arg to "$TO_ORIGIN" --arg ref "$REF" '{
  ref: $ref,
  description: "Legacy hosts → shirushi.ldas.jp, same path and query",
  expression: ("(http.host in {" + $hosts + "})"),
  action: "redirect",
  action_parameters: { from_value: {
    status_code: 308,
    target_url: { expression: ("concat(\"" + $to + "\", http.request.uri.path)") },
    preserve_query_string: true
  } }
}')

PHASE=$API/zones/$ZONE_ID/rulesets/phases/http_request_dynamic_redirect/entrypoint
CURRENT=$(curl -s "${auth[@]}" "$PHASE")
RULESET_ID=$(print -r -- "$CURRENT" | jq -r 'if .success then .result.id else empty end')
EXISTING=$(print -r -- "$CURRENT" | jq -r --arg ref "$REF" 'if .success then (.result.rules // [] | map(select(.ref == $ref)) | .[0].id // empty) else empty end')

print "zone $ZONE_NAME ($ZONE_ID), redirect ruleset: ${RULESET_ID:-none yet}, existing rule: ${EXISTING:-none}"
print "rule:"; print -r -- "$RULE" | jq .

if [[ $APPLY != --apply ]]; then
  print "dry run: nothing changed (add --apply)"
  unset TOKEN
  exit 0
fi

if [[ -z $RULESET_ID ]]; then
  OUT=$(curl -s -X PUT "${auth[@]}" "$PHASE" -d "$(jq -n --argjson r "$RULE" '{rules: [$r]}')")
elif [[ -n $EXISTING ]]; then
  OUT=$(curl -s -X PATCH "${auth[@]}" "$API/zones/$ZONE_ID/rulesets/$RULESET_ID/rules/$EXISTING" -d "$RULE")
else
  OUT=$(curl -s -X POST "${auth[@]}" "$API/zones/$ZONE_ID/rulesets/$RULESET_ID/rules" -d "$RULE")
fi
unset TOKEN
print -r -- "$OUT" | jq '{success, errors}'

print "check:"
for h in "${FROM_HOSTS[@]}"; do curl -sI "https://$h/projects?x=1" | grep -iE '^(HTTP|location)'; done
