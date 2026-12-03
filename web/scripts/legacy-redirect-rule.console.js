/**
 * Legacy host redirect (zone ldas.jp, Single Redirect): anno-studio.ldas.jp/* and shiryo-studio.ldas.jp/*
 * → 308 https://shirushi.ldas.jp + path, query kept (2026-11-16 rename to Shirushi; was shiryo-studio → anno-studio).
 * The ref is unchanged, so running this replaces the old rule in place.
 * Same rule as web/scripts/legacy-redirect-rule.zsh, for when no API token has the redirect permission
 * (2026-11-13: none of the 1Password tokens could even read the redirect phase, all 403).
 * Pattern from ~/git/tools/cloudflare/create-redirect-rules.console.js: the logged-in dashboard calls the same API.
 *
 * Usage:
 *   1. pbcopy < web/scripts/legacy-redirect-rule.console.js
 *   2. open https://dash.cloudflare.com/ (logged in), DevTools console, paste, Enter (Chrome may ask for `allow pasting`)
 *   3. first run is DRY_RUN = true (prints current rules and the plan); set false and paste again to write
 *
 * Safe: existing rules are kept (read, then appended); a rule with the same ref is replaced in place, not duplicated;
 * the current rules are printed as JSON first (PUT them back to undo).
 * The Next middleware gives the same answer today, so this can be created before the switch.
 */
(async () => {
  const DRY_RUN = true; // false to write
  const ZONE_NAME = 'ldas.jp';
  const FROM_HOSTS = ['anno-studio.ldas.jp', 'shiryo-studio.ldas.jp'];
  const TO_ORIGIN = 'https://shirushi.ldas.jp';
  const REF = 'anno-studio-legacy-host';
  const API = 'https://dash.cloudflare.com/api/v4';

  // Writes need X-Cross-Site-Security: dash (otherwise PUT is 403 with an empty body).
  const call = async (path, init = {}) => {
    const res = await fetch(API + path, {
      credentials: 'include',
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Cross-Site-Security': 'dash' },
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* HTML */ }
    return { ok: res.ok && json.success !== false, status: res.status, json, text };
  };

  const z = await call(`/zones?name=${encodeURIComponent(ZONE_NAME)}`);
  const zone = z.json?.result?.[0];
  if (!zone) { console.error(`${ZONE_NAME} not found (HTTP ${z.status}). Logged in, right account?`); return; }

  const epPath = `/zones/${zone.id}/rulesets/phases/http_request_dynamic_redirect/entrypoint`;
  const cur = await call(epPath);
  let existing = [];
  if (cur.ok) existing = cur.json.result?.rules || [];
  else if (cur.status !== 404) { console.error(`cannot read rules (HTTP ${cur.status})`, cur.json?.errors); return; }
  console.log(`current redirect rules: ${existing.length}`);
  existing.forEach((r, i) => console.log(`  ${i + 1}. ${r.description || '(no name)'}  ${r.expression}`));
  console.log('--- backup (PUT {rules: ...} to undo) ---');
  console.log(JSON.stringify({ rules: existing }, null, 2));

  const rule = {
    ref: REF,
    description: 'Legacy hosts → shirushi.ldas.jp, same path and query',
    expression: `(http.host in {${FROM_HOSTS.map((h) => `"${h}"`).join(' ')}})`,
    action: 'redirect',
    action_parameters: {
      from_value: {
        status_code: 308,
        target_url: { expression: `concat("${TO_ORIGIN}", http.request.uri.path)` },
        preserve_query_string: true,
      },
    },
    enabled: true,
  };
  // Keep only fields the PUT accepts for existing rules.
  const keep = ({ id, ref, description, expression, action, action_parameters, enabled }) =>
    ({ id, ref, description, expression, action, action_parameters, enabled });
  const others = existing.filter((r) => r.ref !== REF).map(keep);
  const replaced = existing.some((r) => r.ref === REF);
  console.log(`${replaced ? 'replace' : 'add'}: ${rule.expression} → ${TO_ORIGIN} + path (308, query kept)`);
  if (DRY_RUN) { console.log('%c[DRY_RUN] nothing written', 'color:#c80;font-weight:bold'); return; }

  const put = await call(epPath, { method: 'PUT', body: JSON.stringify({ rules: [...others, rule] }) });
  if (!put.ok) { console.error(`failed (HTTP ${put.status})`, (put.text || '').slice(0, 800)); return; }
  console.log(`%cdone. rules now: ${put.json.result?.rules?.length}`, 'color:#0a0;font-weight:bold');
  FROM_HOSTS.forEach((h) => console.log(`check: curl -s -o /dev/null -D - "https://${h}/projects?x=1" | grep -iE "^HTTP|^location"`));
})();
