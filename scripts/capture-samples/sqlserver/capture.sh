#!/usr/bin/env bash
# Reproducible SQL Server sample-plan capture for PlanReader.
#
# Starts a throwaway SQL Server 2022 Developer container, loads the
# deterministic seed in seed.sql, runs each query once to warm the buffer
# pool, then captures the actual execution plan (SET STATISTICS XML ON)
# into src/fixtures/sqlserver/captured-*.xml.
#
# On Apple silicon the image runs under amd64 emulation (Docker Desktop's
# Rosetta option must be on). Plan shape and row counts are reproducible;
# timings are real measurements from the capturing machine.
#
# Usage: scripts/capture-samples/sqlserver/capture.sh [mssql-image]
set -euo pipefail

IMAGE="${1:-mcr.microsoft.com/mssql/server:2022-latest}"
NAME="planreader-capture-mssql"
PASSWORD="Capture!Pass123" # throwaway container, never exposed on a host port
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/src/fixtures/sqlserver"

started_here=0
if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
  docker run -d --rm --name "$NAME" --platform linux/amd64 \
    -e ACCEPT_EULA=Y -e MSSQL_PID=Developer -e "MSSQL_SA_PASSWORD=$PASSWORD" "$IMAGE" >/dev/null
  started_here=1
  until docker exec "$NAME" /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PASSWORD" -Q "SELECT 1" >/dev/null 2>&1; do sleep 2; done
fi
cleanup() { if [ "$started_here" = 1 ]; then docker stop "$NAME" >/dev/null; fi; }
trap cleanup EXIT

sqlcmd_in() { docker exec -i "$NAME" /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PASSWORD" -b "$@"; }
sq() { sqlcmd_in -y 0 "$@"; }

echo "Seeding (takes a minute under emulation)..."
sq < "$HERE/seed.sql" >/dev/null

capture() {
  local name="$1" query="$2"
  sq -d PlanReaderCapture -Q "SET NOCOUNT ON; $query" >/dev/null
  # sqlcmd prints the query's own result set first, then the plan XML.
  sq -d PlanReaderCapture -Q "SET NOCOUNT ON; SET STATISTICS XML ON; $query" \
    | python3 -I -c 'import sys; t=sys.stdin.read(); s=t.index("<ShowPlanXML"); e=t.index("</ShowPlanXML>")+len("</ShowPlanXML>"); sys.stdout.write(t[s:e]+"\n")' \
    > "$OUT/captured-$name.xml"
  echo "  wrote src/fixtures/sqlserver/captured-$name.xml"
}

echo "Capturing..."
capture correlated-filter-key-lookup "SELECT c.City, COUNT(*) AS Orders, SUM(o.AmountCents) AS RevenueCents FROM dbo.Customers AS c JOIN dbo.Orders AS o ON o.CustomerId = c.Id WHERE c.Country = 'C07' AND c.City = 'C07-city3' AND o.Status = 'paid' GROUP BY c.City;"

capture parallel-hash-aggregate "SELECT TOP (20) o.CustomerId, SUM(o.AmountCents) AS RevenueCents FROM dbo.Orders AS o WHERE o.CreatedAt >= '2025-06-01' GROUP BY o.CustomerId ORDER BY RevenueCents DESC OPTION (MAXDOP 4);"

VERSION="$(sqlcmd_in -h -1 -Q "SET NOCOUNT ON; SELECT CAST(SERVERPROPERTY('ProductVersion') AS varchar(20)) + ' ' + CAST(SERVERPROPERTY('ProductUpdateLevel') AS varchar(20))" | tr -d '\r\n' | sed 's/^ *//; s/ *$//')"
cat > "$HERE/PROVENANCE.md" <<MD
# Captured SQL Server plans

Real actual execution plans (\`SET STATISTICS XML ON\`), not hand-written.
Regenerate with:

    scripts/capture-samples/sqlserver/capture.sh

- Server: SQL Server 2022 Developer $VERSION (docker image \`$IMAGE\`, default configuration, compatibility level 160)
- Data: \`scripts/capture-samples/sqlserver/seed.sql\` (deterministic, no NEWID()/RAND())
- Captured: $(date -u +%Y-%m-%d)

| File | Query |
|---|---|
| \`src/fixtures/sqlserver/captured-correlated-filter-key-lookup.xml\` | Customers x Orders with a correlated \`Country\`/\`City\` filter; nested loops, index seek and key lookup |
| \`src/fixtures/sqlserver/captured-parallel-hash-aggregate.xml\` | TOP 20 customers by revenue since 2025-06-01, \`OPTION (MAXDOP 4)\` |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
MD
echo "Done."
