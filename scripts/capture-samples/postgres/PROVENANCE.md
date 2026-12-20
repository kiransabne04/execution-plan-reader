# Captured PostgreSQL plans

Real `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)` output,
not hand-written. Regenerate with:

    scripts/capture-samples/postgres/capture.sh postgres:17

- Server: PostgreSQL 17.11 (Debian 17.11-1.pgdg13+2) (docker image `postgres:17`, default configuration)
- Data: `scripts/capture-samples/postgres/seed.sql` (deterministic, no random())
- Captured: 2026-12-19

| File | Query and settings |
|---|---|
| `src/fixtures/postgres/captured-correlated-filter-nested-loop.json` | customers x orders, correlated `country`/`city` filter; default settings |
| `src/fixtures/postgres/captured-parallel-hash-join-sort-spill.json` | orders x order_items aggregate; `SET work_mem = '1MB'` |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
