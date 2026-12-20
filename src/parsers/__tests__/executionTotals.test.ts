// Episode 36, Story 36.2 — row/loop/time calculations validated against
// real captured plans (scripts/capture-samples/, src/fixtures/*/captured-*).
// Timings in a capture are real measurements and change when the capture
// script is re-run, so every expectation below is derived from the
// fixture's own raw fields or stated as an invariant, never a hard-coded ms.

import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { applyRules } from "../../rules"
import { buildPlanContext } from "../../rules/types"
import { computeContributionPercent } from "../../graph/detailPanel/computeContributionPercent"
import { comparableRowCounts, inclusiveTimeMs, selfTimeMs, totalActualRows, annotateExecutionTotals } from "../executionTotals"
import { collectNodes, type PlanNode } from "../normalize"
import { parsePostgresJsonPlan } from "../postgres/parseJsonPlan"
import { parseSqlServerShowplanXml } from "../sqlserver/parseShowplanXml"

const FIXTURES = path.resolve(__dirname, "../../fixtures")
const read = (rel: string) => readFileSync(path.join(FIXTURES, rel), "utf8")

const pgNestedLoop = () => parsePostgresJsonPlan(read("postgres/captured-correlated-filter-nested-loop.json"))
const pgParallelSpill = () => parsePostgresJsonPlan(read("postgres/captured-parallel-hash-join-sort-spill.json"))
const ssKeyLookup = () => parseSqlServerShowplanXml(read("sqlserver/captured-correlated-filter-key-lookup.xml")).statements[0].root
const ssBatch = () => parseSqlServerShowplanXml(read("sqlserver/captured-parallel-hash-aggregate.xml")).statements[0].root

const byLabel = (root: PlanNode, label: string) => {
  const found = collectNodes(root).filter((n) => n.rawOperatorLabel === label)
  expect(found.length, `expected a "${label}" node`).toBeGreaterThan(0)
  return found
}

const ALL_CAPTURES: Array<[string, () => PlanNode]> = [
  ["postgres nested loop", pgNestedLoop],
  ["postgres parallel spill", pgParallelSpill],
  ["sqlserver key lookup", ssKeyLookup],
  ["sqlserver batch mode", ssBatch],
]

describe("executionTotals — invariants on every real capture", () => {
  it.each(ALL_CAPTURES)("%s: no node's inclusive time exceeds the root's (no >100%% share)", (_, load) => {
    const root = load()
    const rootMs = inclusiveTimeMs(root)!
    expect(rootMs).toBeGreaterThan(0)
    for (const node of collectNodes(root)) {
      const ms = inclusiveTimeMs(node)
      if (ms !== undefined) expect(ms).toBeLessThanOrEqual(rootMs * 1.05)
    }
    const context = buildPlanContext(root)
    for (const node of collectNodes(root)) {
      const pct = computeContributionPercent(node, context)
      if (pct !== undefined) expect(pct).toBeLessThanOrEqual(105)
    }
  })

  it.each(ALL_CAPTURES)("%s: self time is never negative and never above inclusive", (_, load) => {
    for (const node of collectNodes(load())) {
      const self = selfTimeMs(node)
      const incl = inclusiveTimeMs(node)
      if (self === undefined || incl === undefined) continue
      expect(self).toBeGreaterThanOrEqual(0)
      expect(self).toBeLessThanOrEqual(incl + 1e-9)
    }
  })

  it.each(ALL_CAPTURES)("%s: self times add up to roughly the root's inclusive time", (_, load) => {
    const root = load()
    const sumSelf = collectNodes(root).reduce((s, n) => s + (selfTimeMs(n) ?? 0), 0)
    const rootMs = inclusiveTimeMs(root)!
    // Floors at 0 and engine timer rounding (SQL Server reports whole ms)
    // make this approximate, never exact.
    expect(sumSelf).toBeGreaterThan(rootMs * 0.8)
    expect(sumSelf).toBeLessThan(rootMs * 1.25 + 2)
  })

  it("annotation is idempotent", () => {
    const root = pgParallelSpill()
    const before = collectNodes(root).map((n) => [n.actualInclusiveTimeMs, n.actualSelfTimeMs, n.actualTotalRows])
    annotateExecutionTotals(root)
    expect(collectNodes(root).map((n) => [n.actualInclusiveTimeMs, n.actualSelfTimeMs, n.actualTotalRows])).toEqual(before)
  })
})

describe("executionTotals — Postgres loops and parallel workers", () => {
  it("multiplies per-loop rows by loops", () => {
    const [inner] = byLabel(pgNestedLoop(), "Index Scan")
    expect(inner.loops).toBe(1000)
    expect(totalActualRows(inner)).toBe(inner.actualRows! * 1000)
  })

  it("divides a parallel node's time×loops by the processes under its Gather", () => {
    const root = pgNestedLoop()
    const [gather] = byLabel(root, "Gather")
    const processes = gather.children[0].loops!
    expect(processes).toBeGreaterThanOrEqual(2)
    const [inner] = byLabel(root, "Index Scan")
    expect(inclusiveTimeMs(inner)).toBeCloseTo((inner.actualTimeMs! * inner.loops!) / processes, 6)
  })

  it("does not charge a nested loop with its inner side's repeated executions", () => {
    const root = pgNestedLoop()
    const [nl] = byLabel(root, "Nested Loop")
    const naiveSelf = Math.max(0, nl.actualTimeMs! - nl.children.reduce((s, c) => s + (c.actualTimeMs ?? 0), 0))
    // The raw subtraction treated 1,000 inner executions as one.
    expect(selfTimeMs(nl)!).toBeLessThan(naiveSelf)
    expect(selfTimeMs(nl)!).toBeLessThan(inclusiveTimeMs(nl)! * 0.5)
  })

  it("root inclusive time stays within the reported Execution Time", () => {
    const root = pgParallelSpill()
    expect(inclusiveTimeMs(root)!).toBeLessThanOrEqual(root.executionTimeMs!)
  })
})

describe("executionTotals — SQL Server threads, batch mode and estimates", () => {
  it("uses the slowest thread, not the thread sum, for a parallel operator", () => {
    const root = ssKeyLookup()
    const parallelNodes = collectNodes(root).filter((n) => (n.parallel?.perWorker?.length ?? 0) > 1)
    expect(parallelNodes.length).toBeGreaterThan(0)
    for (const node of parallelNodes) {
      const max = Math.max(...node.parallel!.perWorker!.map((w) => w.timeMs ?? 0))
      const own = node.attributes["ActualExecutionMode"] === "Batch" ? selfTimeMs(node) : inclusiveTimeMs(node)
      expect(own).toBe(max)
    }
  })

  it("treats batch-mode time as the operator's own time", () => {
    const root = ssBatch()
    const [hash] = byLabel(root, "Hash Match")
    expect(hash.attributes["ActualExecutionMode"]).toBe("Batch")
    const childIncl = hash.children.reduce((s, c) => s + (inclusiveTimeMs(c) ?? 0), 0)
    expect(inclusiveTimeMs(hash)).toBe(selfTimeMs(hash)! + childIncl)
  })

  it("compares a per-execution estimate against all-executions actual on the same basis", () => {
    const root = ssKeyLookup()
    const lookup = collectNodes(root).find((n) => n.operatorType === "key_lookup")!
    expect(lookup.loops).toBeGreaterThan(1000)
    const counts = comparableRowCounts(lookup)!
    expect(counts.basis).toBe("all-executions")
    expect(counts.estimated).toBeCloseTo(lookup.estimatedRows! * counts.estimatedExecutions!, 6)
  })

  it("no longer flags accurate per-execution estimates on the inner side of a nested loop", () => {
    const root = ssKeyLookup()
    applyRules(root, buildPlanContext(root))
    const innerSide = collectNodes(root).filter((n) => (n.loops ?? 0) >= 1000)
    expect(innerSide.length).toBeGreaterThanOrEqual(2)
    for (const node of innerSide) {
      expect(node.warnings.map((w) => w.ruleId)).not.toContain("bad-row-estimate")
    }
  })
})

describe("Story 36.2 — findings on the real Postgres spill capture", () => {
  const analyzed = () => {
    const root = pgParallelSpill()
    applyRules(root, buildPlanContext(root))
    return root
  }
  const firing = (root: PlanNode, ruleId: string) =>
    collectNodes(root).filter((n) => n.warnings.some((w) => w.ruleId === ruleId)).map((n) => n.rawOperatorLabel)

  it("reports temp I/O only on the operators that did it, not on every ancestor", () => {
    expect(firing(analyzed(), "temp-io").sort()).toEqual(["Hash", "Hash Join", "Sort"])
  })

  it("reports cache misses only on the scans that read from disk", () => {
    expect(firing(analyzed(), "buffer-cache-inefficiency")).toEqual(["Seq Scan", "Seq Scan"])
  })

  it("does not call a top-N Sort cut short by its Limit an estimate error", () => {
    expect(firing(analyzed(), "bad-row-estimate")).toEqual([])
  })

  it("states parallel scan size across all processes", () => {
    const scans = collectNodes(analyzed()).filter((n) => n.rawOperatorLabel === "Seq Scan")
    for (const scan of scans) {
      const w = scan.warnings.find((x) => x.ruleId === "seq-scan-on-large-table")!
      expect(w.shortText).toContain(`(${(scan.actualRows! * scan.loops!).toLocaleString("en-US")} rows)`)
    }
  })
})
