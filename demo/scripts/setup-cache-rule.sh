#!/usr/bin/env bash
# Create or update the Cloudflare cache rule in cloudflare/cache-rule.json.
# Other cache rules in the zone are left alone.
#
# CLOUDFLARE_API_TOKEN needs Zone > Cache Rules > Edit on the zone.
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN}"
ZONE_NAME="${ZONE_NAME:-opencall-api.com}"
RULE_FILE="$(cd "$(dirname "$0")/.." && pwd)/cloudflare/cache-rule.json"
API="https://api.cloudflare.com/client/v4"
PHASE="http_request_cache_settings"

# The token goes in through a file descriptor, to keep it out of the process list.
cf() {
  curl -sS -H @<(printf 'Authorization: Bearer %s' "$CLOUDFLARE_API_TOKEN") \
    -H "Content-Type: application/json" "$@"
}
check() {
  jq -e '.success' >/dev/null <<<"$1" || { echo "Cloudflare refused: $(jq -c '.errors' <<<"$1")" >&2; exit 1; }
}

zone="$(cf "$API/zones?name=$ZONE_NAME")"; check "$zone"
zone_id="$(jq -er '.result[0].id' <<<"$zone")"

current="$(cf "$API/zones/$zone_id/rulesets/phases/$PHASE/entrypoint")"
if jq -e '.success' >/dev/null <<<"$current"; then
  ruleset_id="$(jq -r '.result.id' <<<"$current")"
  ref="$(jq -r '.ref' "$RULE_FILE")"
  rule_id="$(jq -r --arg ref "$ref" '.result.rules[]? | select(.ref == $ref) | .id' <<<"$current")"
  if [ -n "$rule_id" ]; then
    done_="$(cf -X PATCH "$API/zones/$zone_id/rulesets/$ruleset_id/rules/$rule_id" --data @"$RULE_FILE")"
  else
    done_="$(cf -X POST "$API/zones/$zone_id/rulesets/$ruleset_id/rules" --data @"$RULE_FILE")"
  fi
elif jq -e 'any(.errors[]; .code == 10003)' >/dev/null <<<"$current"; then
  # The zone has no cache rules yet, so there is nothing to overwrite.
  done_="$(jq '{rules: [.]}' "$RULE_FILE" | cf -X PUT "$API/zones/$zone_id/rulesets/phases/$PHASE/entrypoint" --data @-)"
else
  check "$current"
fi
check "$done_"
jq -r '.result.rules[] | "\(.enabled)\t\(.description)"' <<<"$done_"
