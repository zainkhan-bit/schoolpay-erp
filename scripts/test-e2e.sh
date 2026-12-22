#!/usr/bin/env bash
# Browser tests on a disposable database, with the production build connected as the restricted database role.
#   scripts/test-e2e.sh                     every spec file
#   scripts/test-e2e.sh --shard 1/4         one part of them (whole files, spread evenly)
#   scripts/test-e2e.sh tenant-isolation    chosen spec files
# Needs a local PostgreSQL whose login may create databases and roles (TEST_DATABASE_URL), and `npm run build:e2e` first.
set -euo pipefail
cd "$(dirname "$0")/.."

server="${TEST_DATABASE_URL:-postgres://schoolpay:schoolpay@localhost:5432/postgres}"
case "$server" in *@localhost:*|*@127.0.0.1:*) ;; *) echo "The browser tests only run against a local PostgreSQL."; exit 1;; esac
port="${E2E_PORT:-3110}"; name="schoolpay_e2e_$port"; base="${server%/*}"; app_password="local-tests-only"
shard=""; specs=()
while [ $# -gt 0 ]; do case "$1" in --shard) shard="$2"; shift 2;; *) specs+=("$1"); shift;; esac; done
if [ -n "$shard" ]; then
  part="${shard%/*}"; of="${shard#*/}"
  mapfile -t specs < <(node scripts/e2e-shard.mjs "$part" "$of")
fi

set -a
# The same settings as `npm run build:e2e`: nothing here is a real secret.
. scripts/e2e.env
set +a

psql "$server" -qv ON_ERROR_STOP=1 -c "drop database if exists $name with (force)" -c "create database $name"
if [ -n "${E2E_TEMPLATE:-}" ]; then psql "$server" -qv ON_ERROR_STOP=1 -c "drop database $name" -c "create database $name template $E2E_TEMPLATE"
else
  DATABASE_URL="$base/$name" npx tsx scripts/db.ts migrate > /dev/null
  DATABASE_URL="$base/$name" npx tsx scripts/db.ts seed
fi
psql "$server" -qv ON_ERROR_STOP=1 -c "alter role schoolpay_app login nobypassrls password '$app_password'"
app_url="$(echo "$base/$name" | sed -E "s#//[^@]+@#//schoolpay_app:$app_password@#")"

# Several runs may share one build: the first one puts the static files next to the server.
( flock 9
  if ! cmp -s .next/BUILD_ID .next/standalone/.static-for; then
    rm -rf .next/standalone/.next/static && cp -r .next/static .next/standalone/.next/static
    if [ -d public ]; then cp -r public .next/standalone/; fi
    cp .next/BUILD_ID .next/standalone/.static-for
  fi ) 9> .next/static.lock
pids=()
trap 'for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done' EXIT
# A scanner of its own, so runs side by side don't take each other's away.
export CLAMD_PORT=$((port + 100))
node scripts/clamd-simulator.mjs > "/tmp/schoolpay-scanner-$port.log" 2>&1 & pids+=($!)
DATABASE_URL="$app_url" PORT="$port" HOSTNAME=127.0.0.1 NODE_ENV=production node .next/standalone/server.js > "/tmp/schoolpay-e2e-$port.log" 2>&1 & pids+=($!)
if ! curl -s -o /dev/null "$PAYMENTS_SIMULATOR_ORIGIN"; then node scripts/jazzcash-simulator.mjs > /tmp/schoolpay-simulator.log 2>&1 & pids+=($!); fi
for _ in $(seq 60); do curl -sf -o /dev/null "http://localhost:$port/api/health" && break; sleep 0.5; done

status=0
DATABASE_URL="$base/$name" APP_DATABASE_URL="$app_url" E2E_BASE_URL="http://localhost:$port" npx playwright test "${specs[@]}" --trace off --output "test-results/$port" || status=$?
[ $status -ne 0 ] && { echo "Server errors:"; grep -E "Error:" "/tmp/schoolpay-e2e-$port.log" | sort | uniq -c | sort -rn | head -20 || true; }
[ "${E2E_KEEP:-}" ] || { kill "${pids[@]}" 2>/dev/null || true; psql "$server" -qc "drop database if exists $name with (force)"; }
exit $status
