# Captured SQL Server plans

Real actual execution plans (`SET STATISTICS XML ON`), not hand-written.
Regenerate with:

    scripts/capture-samples/sqlserver/capture.sh

- Server: SQL Server 2022 Developer 16.0.4295.3 CU27 (docker image `mcr.microsoft.com/mssql/server:2022-latest`, default configuration, compatibility level 160)
- Data: `scripts/capture-samples/sqlserver/seed.sql` (deterministic, no NEWID()/RAND())
- Captured: 2026-12-19

| File | Query |
|---|---|
| `src/fixtures/sqlserver/captured-correlated-filter-key-lookup.xml` | Customers x Orders with a correlated `Country`/`City` filter; nested loops, index seek and key lookup |
| `src/fixtures/sqlserver/captured-parallel-hash-aggregate.xml` | TOP 20 customers by revenue since 2025-06-01, `OPTION (MAXDOP 4)` |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
