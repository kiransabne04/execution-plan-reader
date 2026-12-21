// Design review, spec §6 `1d`: "New: sample buttons loading from
// src/fixtures/, one per engine, each chosen to fire a different rule."
// Vite's `?raw` import suffix bundles each fixture's literal text at BUILD
// time — no runtime `fetch`, so this stays within the privacy-architecture
// skill's no-network-calls rule for the rule-based path (the exact same
// guarantee the file-picker/drop path already relies on: a string handed
// straight to the existing `analyzePlanText`, no new parse path).
//
// One real fixture per engine, chosen to fire a distinct rule the same way
// the spec asks — labels describe what that FIXTURE actually contains,
// not the spec mockup's own placeholder numbers (which belong to a
// different, illustrative plan the mockup invented, not a real fixture in
// this repo).
//
// Episode 36, Story 36.1 — the Postgres and SQL Server samples are now real
// plans captured from a real database by scripts/capture-samples/ (seed,
// queries, server version and capture date are in each engine's
// PROVENANCE.md there). The earlier hand-written samples hid two parser
// bugs that only a real plan showed (SQL Server key lookups and execution
// mode). Snowflake has no local container to capture from: its sample stays
// hand-written and says so in the UI (`provenance`), until
// scripts/capture-samples/snowflake/capture.sql is run on a real account.
import postgresCaptured from "../fixtures/postgres/captured-correlated-filter-nested-loop.json?raw"
import sqlserverCaptured from "../fixtures/sqlserver/captured-correlated-filter-key-lookup.xml?raw"
import snowflakeRemoteSpill from "../fixtures/snowflake/spill-to-remote-disk.json?raw"

export interface SampleFixture {
  engine: "postgres" | "sqlserver" | "snowflake"
  engineLabel: string
  formatLabel: string
  description: string
  /** The fixture's own real filename under src/fixtures/ — shown in the
   * app-bar's filename slot once loaded (design review, header PNG
   * reference), same honest-name treatment a real dropped/picked file
   * gets, never an invented one. */
  filename: string
  /** Shown next to the sample so nobody mistakes a hand-written plan for a
   * real one: where the plan came from, in a few words. */
  provenance: string
  /** True only for plans captured from a real database. */
  captured: boolean
  text: string
}

export const SAMPLE_FIXTURES: readonly SampleFixture[] = [
  {
    engine: "postgres",
    engineLabel: "Postgres",
    formatLabel: "EXPLAIN JSON",
    description: "correlated filters underestimated 33×, then a nested loop run 1,000 times",
    filename: "captured-correlated-filter-nested-loop.json",
    provenance: "Real capture, PostgreSQL 17",
    captured: true,
    text: postgresCaptured,
  },
  {
    engine: "sqlserver",
    engineLabel: "SQL Server",
    formatLabel: "Showplan XML",
    description: "parallel nested loops with a key lookup run 10,000 times",
    filename: "captured-correlated-filter-key-lookup.xml",
    provenance: "Real capture, SQL Server 2022",
    captured: true,
    text: sqlserverCaptured,
  },
  {
    engine: "snowflake",
    engineLabel: "Snowflake",
    formatLabel: "Operator stats JSON",
    description: "aggregate spilling to remote storage",
    filename: "spill-to-remote-disk.json",
    provenance: "Illustrative, hand-written",
    captured: false,
    text: snowflakeRemoteSpill,
  },
]
