#!/usr/bin/env bash
# Reproducible PostgreSQL sample-plan capture for PlanReader.
#
# Starts a throwaway postgres container, loads the deterministic seed in
# seed.sql, runs each query once to warm the cache, then captures
# EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON) into
# src/fixtures/postgres/captured-*.json.
#
# Plan shape and row counts are reproducible. Timings are real
# measurements from the machine that ran this script and will differ.
#
# Usage: scripts/capture-samples/postgres/capture.sh [postgres-image]
set -euo pipefail

IMAGE="${1:-postgres:17}"
NAME="planreader-capture-pg"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/src/fixtures/postgres"

started_here=0
if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
  docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=capture "$IMAGE" >/dev/null
  started_here=1
  until docker exec "$NAME" pg_isready -U postgres -q; do sleep 1; done
  sleep 2
fi
cleanup() { if [ "$started_here" = 1 ]; then docker stop "$NAME" >/dev/null; fi; }
trap cleanup EXIT

psql_in() { docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -qtA "$@"; }

echo "Seeding..."
psql_in < "$HERE/seed.sql" 2>&1 | grep -v '^NOTICE' || true

capture() {
  local name="$1" settings="$2" query="$3"
  # Warm-up run so the captured plan reflects a warm cache, not first-touch I/O.
  printf '%s\n%s\n' "$settings" "$query" | psql_in >/dev/null
  printf '%s\nEXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)\n%s\n' "$settings" "$query" \
    | psql_in | grep -v '^SET$' > "$OUT/captured-$name.json"
  echo "  wrote src/fixtures/postgres/captured-$name.json"
}

echo "Capturing..."
capture correlated-filter-nested-loop "" "
SELECT c.city, count(*) AS orders, sum(o.amount_cents) AS revenue_cents
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE c.country = 'C07' AND c.city = 'C07-city3' AND o.status = 'paid'
GROUP BY c.city;"

capture parallel-hash-join-sort-spill "SET work_mem = '1MB';" "
SELECT o.customer_id, sum(i.quantity) AS units
FROM orders o
JOIN order_items i ON i.order_id = o.id
WHERE o.created_at >= date '2025-06-01'
GROUP BY o.customer_id
ORDER BY units DESC
LIMIT 20;"

VERSION="$(psql_in -c 'SHOW server_version')"
cat > "$HERE/PROVENANCE.md" <<MD
# Captured PostgreSQL plans

Real \`EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)\` output,
not hand-written. Regenerate with:

    scripts/capture-samples/postgres/capture.sh $IMAGE

- Server: PostgreSQL $VERSION (docker image \`$IMAGE\`, default configuration)
- Data: \`scripts/capture-samples/postgres/seed.sql\` (deterministic, no random())
- Captured: $(date -u +%Y-%m-%d)

| File | Query and settings |
|---|---|
| \`src/fixtures/postgres/captured-correlated-filter-nested-loop.json\` | customers x orders, correlated \`country\`/\`city\` filter; default settings |
| \`src/fixtures/postgres/captured-parallel-hash-join-sort-spill.json\` | orders x order_items aggregate; \`SET work_mem = '1MB'\` |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
MD
echo "Done."
