#!/usr/bin/env bash
# Smoke test a deployed stack: health, readiness, and (with an API key and a vendor URL) the main flow end to end
# without a model key: build an eval set, register the vendor, start a run (with an idempotent retry), wait for the
# worker, check the citation scores, review one answer, and read the comparison.
# Usage: scripts/smoke.sh <base-url> [api-key] [vendor-url as the worker reaches it, e.g. http://mock-vendor:4000]
set -euo pipefail
BASE="${1:?usage: smoke.sh <base-url> [api-key] [vendor-url]}"
KEY="${2:-}"
VENDOR="${3:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
field() { sed -n "s/.*\"$1\":\([0-9][0-9]*\).*/\1/p"; }

[ "$(status "$BASE/healthz")" = 200 ] || fail "healthz"
[ "$(status "$BASE/readyz")" = 200 ] || fail "readyz"

if [ -n "$KEY" ] && [ -n "$VENDOR" ]; then
  AUTH=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
  post() { curl -sf -X POST "$BASE$1" "${AUTH[@]}" "${@:3}" -d "$2"; }
  N="smoke-$RANDOM$RANDOM"
  SET=$(post /v1/eval-sets "{\"name\":\"$N\",\"practiceArea\":\"Commercial\"}" | field id)
  [ -n "$SET" ] || fail "create eval set"
  post "/v1/eval-sets/$SET/items" '{"items":[
    {"question":"What is the limitation period for breach of contract?","goldAnswer":"Three years from the breach.","keyPoints":["three years"],"citations":["Limitation Act 1963 Article 55"]},
    {"question":"Does naming a venue make it the seat?","goldAnswer":"Yes, absent a contrary indication.","citations":["BGS SGS Soma JV v. NHPC"]}]}' \
    | grep -q '"added":2' || fail "add items"
  VID=$(post /v1/vendors "{\"name\":\"$N\",\"url\":\"$VENDOR/\"}" | field id)
  [ -n "$VID" ] || fail "register vendor (is ALLOW_INSECURE_VENDOR_URLS on for an http mock?)"
  IDEM="smoke-$RANDOM-$RANDOM"
  BODY="{\"setId\":$SET,\"vendorId\":$VID,\"label\":\"smoke\"}"
  RUN=$(post /v1/runs "$BODY" -H "idempotency-key: $IDEM" | field id)
  [ -n "$RUN" ] || fail "start run"
  [ "$(post /v1/runs "$BODY" -H "idempotency-key: $IDEM" | field id)" = "$RUN" ] || fail "idempotent retry started a second run"
  for _ in $(seq 1 60); do
    curl -sf "$BASE/v1/runs/$RUN" "${AUTH[@]}" | grep -q '"status":"done"' && break
    sleep 1
  done
  REPORT=$(curl -sf "$BASE/v1/runs/$RUN" "${AUTH[@]}")
  echo "$REPORT" | grep -q '"status":"done"' || fail "run $RUN did not finish: $REPORT"
  echo "$REPORT" | grep -q '"citationRecall":1' || fail "run $RUN scored citations wrong: $REPORT"
  ITEM=$(curl -sf "$BASE/v1/runs/$RUN/items" "${AUTH[@]}" | field id)
  [ "$(status -X POST "$BASE/v1/run-items/$ITEM/review" "${AUTH[@]}" -d '{"verdict":"correct","by":"smoke"}')" = 204 ] || fail "review"
  curl -sf "$BASE/v1/runs/$RUN" "${AUTH[@]}" | grep -q '"reviewed":1' || fail "review not counted"
  curl -sf "$BASE/v1/eval-sets/$SET/compare" "${AUTH[@]}" | grep -q "\"vendorName\":\"$N\"" || fail "compare"
fi
echo "smoke ok: $BASE"
