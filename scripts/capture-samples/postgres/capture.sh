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

# ONLY="name.json name.txt" captures just those files (adding a fixture without
# re-timing the others); PROVENANCE.md is then left for a manual row.
# TAG="-pg18" adds a suffix to every file name, so another server version
# can be captured next to the PostgreSQL 17 files: capture.sh postgres:18
wanted() { [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $1 "* ]]; }
TAG="${TAG:-}"

capture() {
  local name="$1" settings="$2" query="$3"
  name="$name$TAG"
  wanted "$name.json" || return 0
  # Warm-up run so the captured plan reflects a warm cache, not first-touch I/O.
  printf '%s\n%s\n' "$settings" "$query" | psql_in >/dev/null
  printf '%s\nEXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)\n%s\n' "$settings" "$query" \
    | psql_in | grep -v '^SET$' > "$OUT/captured-$name.json"
  echo "  wrote src/fixtures/postgres/captured-$name.json"
}

# TEXT format, as most people paste it; $options is the EXPLAIN option list.
capture_text() {
  local name="$1" options="$2" settings="$3" query="$4"
  name="$name$TAG"
  wanted "$name.txt" || return 0
  printf '%s\n%s\n' "$settings" "$query" | psql_in >/dev/null
  printf '%s\nEXPLAIN (%s)\n%s\n' "$settings" "$options" "$query" \
    | psql_in | grep -v '^SET$' > "$OUT/captured-$name.txt"
  echo "  wrote src/fixtures/postgres/captured-$name.txt"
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

capture_text correlated-filter-nested-loop "ANALYZE, BUFFERS" "" "
SELECT c.city, count(*) AS orders, sum(o.amount_cents) AS revenue_cents
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE c.country = 'C07' AND c.city = 'C07-city3' AND o.status = 'paid'
GROUP BY c.city;"

SPILL_QUERY="
SELECT o.customer_id, sum(i.quantity) AS units
FROM orders o
JOIN order_items i ON i.order_id = o.id
WHERE o.created_at >= date '2025-06-01'
GROUP BY o.customer_id
ORDER BY units DESC
LIMIT 20;"
capture_text parallel-hash-join-sort-spill "ANALYZE, BUFFERS" "SET work_mem = '1MB';" "$SPILL_QUERY"
capture_text parallel-hash-join-sort-spill-verbose "ANALYZE, BUFFERS, VERBOSE" "SET work_mem = '1MB';" "$SPILL_QUERY"

# Parallel hash aggregate that spills in the leader and in each worker
# (PostgreSQL 13+ reports Disk Usage per process).
HASHAGG_SETTINGS="SET work_mem = '1MB'; SET enable_sort = off; SET enable_indexscan = off; SET enable_bitmapscan = off;"
HASHAGG_QUERY="
SELECT customer_id, count(*) AS orders, sum(amount_cents) AS revenue_cents
FROM orders
GROUP BY customer_id;"
capture parallel-hash-aggregate-spill "$HASHAGG_SETTINGS" "$HASHAGG_QUERY"
capture_text parallel-hash-aggregate-spill "ANALYZE, BUFFERS" "$HASHAGG_SETTINGS" "$HASHAGG_QUERY"

if [ -n "${ONLY:-}" ]; then echo "Done (ONLY set: PROVENANCE.md not rewritten)."; exit 0; fi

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
| \`src/fixtures/postgres/captured-correlated-filter-nested-loop.txt\` | same query, TEXT \`(ANALYZE, BUFFERS)\` |
| \`src/fixtures/postgres/captured-parallel-hash-join-sort-spill.txt\` | same spill query, TEXT \`(ANALYZE, BUFFERS)\`: per-worker sort lines inline |
| \`src/fixtures/postgres/captured-parallel-hash-join-sort-spill-verbose.txt\` | same, TEXT \`(ANALYZE, BUFFERS, VERBOSE)\`: per-worker blocks |
| \`src/fixtures/postgres/captured-parallel-hash-aggregate-spill.{json,txt}\` | orders grouped by customer; \`work_mem = '1MB'\`, sort/index/bitmap scans off: parallel hash aggregate spilling in every process |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
MD
echo "Done."
