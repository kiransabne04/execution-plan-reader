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

Added 2026-12-20 with `ONLY=… capture.sh` (same server, image and seed;
the files above were not re-captured):

| File | Query and settings |
|---|---|
| `src/fixtures/postgres/captured-parallel-hash-join-sort-spill.txt` | same spill query, TEXT `(ANALYZE, BUFFERS)`: per-worker sort lines inline |
| `src/fixtures/postgres/captured-parallel-hash-join-sort-spill-verbose.txt` | same, TEXT `(ANALYZE, BUFFERS, VERBOSE)`: per-worker blocks |
| `src/fixtures/postgres/captured-parallel-hash-aggregate-spill.{json,txt}` | orders grouped by customer; `work_mem = '1MB'`, sort/index/bitmap scans off: parallel hash aggregate spilling in every process |

PostgreSQL 18 (image `postgres:18`, server 18.6), captured 2026-12-20 with
`TAG=-pg18 ONLY=… capture.sh postgres:18`. 18 prints actual rows with two
decimals:

| File | Query and settings |
|---|---|
| `src/fixtures/postgres/captured-correlated-filter-nested-loop-pg18.{json,txt}` | the nested-loop sample query, JSON and TEXT `(ANALYZE, BUFFERS)` |

Row counts and plan shape are reproducible from the seed. Timings are
measured on the capturing machine and differ between runs.
