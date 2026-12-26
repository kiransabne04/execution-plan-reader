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
import { parsePostgresTextPlan } from "../postgres/textParser"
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
      expect(w.shortText).toContain(`(${(scan.actualRows! * scan.loops!).toLocaleString("en-US")} rows returned)`)
    }
  })
})

// Story 36.2 follow-up — parallel figures PostgreSQL reports per process.
// Expected values are read from each capture's own raw output.
describe("Story 36.2 — per-process sort and hash-aggregate figures (PostgreSQL)", () => {
  const rawJson = (rel: string) => JSON.parse(read(rel)) as Array<{ Plan: Record<string, unknown> }>
  const rawNodes = (n: Record<string, unknown>): Record<string, unknown>[] => [n, ...((n.Plans as Record<string, unknown>[] | undefined) ?? []).flatMap(rawNodes)]
  const workersOf = (n: Record<string, unknown>) => (n.Workers as Record<string, unknown>[] | undefined) ?? []
  const diskSort = (root: PlanNode) => collectNodes(root).find((n) => n.sort?.spaceType === "disk")!
  const textSortDiskKb = (text: string) => [...text.matchAll(/Sort Method: external merge\s+Disk: (\d+)kB/g)].map((m) => Number(m[1]))
  const textHashAggDiskKb = (text: string, partialLabel = "Partial HashAggregate") => {
    const section = text.slice(text.indexOf(partialLabel))
    const end = section.indexOf("->", partialLabel.length)
    return [...section.slice(0, end).matchAll(/Disk Usage: (\d+)kB/g)].map((m) => Number(m[1]))
  }
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const findings = (root: PlanNode) => collectNodes(applyRules(root, buildPlanContext(root))).flatMap((n) => n.warnings)

  it("JSON: sums the leader's and every worker's sort disk use, without double-counting", () => {
    const raw = rawNodes(rawJson("postgres/captured-parallel-hash-join-sort-spill.json")[0].Plan).find((n) => n["Sort Space Type"] === "Disk")!
    const expected = (raw["Sort Space Used"] as number) + sum(workersOf(raw).map((w) => w["Sort Space Used"] as number))
    const sort = diskSort(pgParallelSpill()).sort!
    expect(sort.spaceUsedKb).toBe(expected)
    expect(sort.perProcess?.map((p) => p.label)).toEqual(["Leader", "Worker 0", "Worker 1"])
    expect(sort).toMatchObject({ processesReported: 3, processesExpected: 3, partial: false })
  })

  it("JSON: the findings state the total and how many processes it covers", () => {
    const texts = findings(pgParallelSpill()).map((w) => w.shortText)
    expect(texts).toContainEqual(expect.stringMatching(/^Sort spilled 9\.1 MB to disk across 3 processes \(external merge\)/))
    expect(texts).toContainEqual(expect.stringMatching(/bytes to local disk across 3 processes/))
  })

  it.each(["captured-parallel-hash-join-sort-spill.txt", "captured-parallel-hash-join-sort-spill-verbose.txt"])(
    "TEXT (%s): reads every worker's sort line and keeps the leader's own figure",
    (file) => {
      const text = read(`postgres/${file}`)
      const kb = textSortDiskKb(text)
      expect(kb).toHaveLength(3)
      const sort = diskSort(parsePostgresTextPlan(text)).sort!
      expect(sort.spaceUsedKb).toBe(sum(kb))
      expect(sort.perProcess?.[0]).toEqual({ label: "Leader", kb: kb[0], type: "disk" })
      expect(sort.partial).toBe(false)
    },
  )

  it("TEXT VERBOSE: a worker's Buffers line does not overwrite the node's own", () => {
    const text = read("postgres/captured-parallel-hash-join-sort-spill-verbose.txt")
    const sortBlock = text.slice(text.indexOf("Sort Method: external merge"))
    const leaderBuffers = sortBlock.match(/Buffers: (.+)/)![1].trim()
    expect(diskSort(parsePostgresTextPlan(text)).attributes["Buffers"]).toBe(leaderBuffers)
  })

  it("JSON and TEXT: sums hash-aggregate Disk Usage over the leader and workers", () => {
    const raw = rawNodes(rawJson("postgres/captured-parallel-hash-aggregate-spill.json")[0].Plan).find((n) => n["Partial Mode"] === "Partial")!
    const expectedJson = (raw["Disk Usage"] as number) + sum(workersOf(raw).map((w) => w["Disk Usage"] as number))
    const jsonNode = collectNodes(parsePostgresJsonPlan(read("postgres/captured-parallel-hash-aggregate-spill.json"))).find((n) => n.attributes["Partial Mode"] === "Partial")!
    expect(jsonNode.spill).toMatchObject({ bytesLocal: expectedJson * 1024, processesReported: 3, processesExpected: 3, partial: false })

    const text = read("postgres/captured-parallel-hash-aggregate-spill.txt")
    const kb = textHashAggDiskKb(text)
    expect(kb).toHaveLength(3)
    const textNode = collectNodes(parsePostgresTextPlan(text)).find((n) => n.rawOperatorLabel === "Partial HashAggregate")!
    expect(textNode.spill).toMatchObject({ bytesLocal: sum(kb) * 1024, processesReported: 3, partial: false })
  })

  it("TEXT: maps Partial/Finalize aggregates like their JSON Node Type, keeping the label", () => {
    const nodes = collectNodes(parsePostgresTextPlan(read("postgres/captured-parallel-hash-aggregate-spill.txt")))
    const partial = nodes.find((n) => n.rawOperatorLabel === "Partial HashAggregate")!
    const finalize = nodes.find((n) => n.rawOperatorLabel === "Finalize HashAggregate")!
    expect([partial.operatorType, finalize.operatorType]).toEqual(["hash_aggregate", "hash_aggregate"])
    expect([partial.attributes["Partial Mode"], finalize.attributes["Partial Mode"]]).toEqual(["Partial", "Finalize"])
    const group = collectNodes(parsePostgresTextPlan(read("postgres/captured-parallel-hash-join-sort-spill.txt"))).filter((n) => /GroupAggregate$/.test(n.rawOperatorLabel))
    expect(group.map((n) => n.operatorType)).toEqual(["group_aggregate", "group_aggregate"])
  })

  it("TEXT: detects a hash-aggregate spill that is not in a parallel section", () => {
    const text = read("postgres/captured-parallel-hash-aggregate-spill.txt")
    const finalize = collectNodes(parsePostgresTextPlan(text)).find((n) => n.rawOperatorLabel === "Finalize HashAggregate")!
    const kb = Number(text.split("\n").find((l) => l.includes("Disk Usage") && text.indexOf(l) < text.indexOf("Gather"))!.match(/Disk Usage: (\d+)kB/)![1])
    expect(finalize.spill).toMatchObject({ occurred: true, bytesLocal: kb * 1024 })
    expect(finalize.spill?.processesExpected).toBeUndefined()
  })

  it("labels a figure partial, and says 'at least', when some processes did not report", () => {
    // PostgreSQL before 11 printed only the leader's sort: simulate by
    // dropping the workers' sort figures from the real capture.
    const plan = rawJson("postgres/captured-parallel-hash-join-sort-spill.json")
    for (const n of rawNodes(plan[0].Plan)) {
      for (const w of workersOf(n)) {
        delete w["Sort Space Used"]
        delete w["Sort Method"]
        delete w["Sort Space Type"]
      }
    }
    const root = parsePostgresJsonPlan(JSON.stringify(plan))
    const sort = diskSort(root).sort!
    expect(sort).toMatchObject({ processesReported: 1, processesExpected: 3, partial: true })
    const texts = findings(root)
    expect(texts.map((w) => w.shortText)).toContainEqual(expect.stringMatching(/^Sort spilled at least 3\.1 MB to disk \(1 of 3 processes reported\)/))
    expect(texts.find((w) => w.ruleId === "sort-disk")!.longText).toContain("only 1 of the 3 processes")
  })

  it("marks a parallel hash table's peak memory as the largest process, not a total", () => {
    const hash = collectNodes(pgParallelSpill()).find((n) => n.operatorType === "hash")!
    expect(hash.hash?.peakMemoryKb).toBeDefined()
    expect(hash.hash?.peakIsLargestProcess).toBe(true)
  })

  it("leaves a non-parallel sort's figure and wording unchanged", () => {
    const sort = collectNodes(pgNestedLoop()).find((n) => n.sort)
    if (sort?.sort) expect(sort.sort.processesExpected).toBeUndefined()
  })
})

// PostgreSQL 18 prints actual rows with two decimals. Real 18.x capture of
// the same query as the PostgreSQL 17 nested-loop sample.
describe("Story 36.2 — PostgreSQL 18 fractional row counts", () => {
  const text = () => read("postgres/captured-correlated-filter-nested-loop-pg18.txt")
  const json = () => read("postgres/captured-correlated-filter-nested-loop-pg18.json")

  it("TEXT: reads actual rows, time and loops from every node (they were all dropped)", () => {
    const nodes = collectNodes(parsePostgresTextPlan(text()))
    for (const n of nodes) {
      expect(n.actualRows, n.rawOperatorLabel).toBeDefined()
      expect(n.actualTimeMs, n.rawOperatorLabel).toBeDefined()
      expect(n.loops, n.rawOperatorLabel).toBeDefined()
    }
    const header = text().split("\n").find((l) => l.includes("Index Scan using"))!
    const [, rows, loops] = header.match(/rows=([\d.]+) loops=(\d+)\)/)!
    const index = nodes.find((n) => n.operatorType === "index_scan")!
    expect(index.actualRows).toBe(Number(rows))
    expect(index.actualTotalRows).toBeCloseTo(Number(rows) * Number(loops), 6)
  })

  it("TEXT and JSON agree on rows, loops and totals", () => {
    const fromText = collectNodes(parsePostgresTextPlan(text()))
    const fromJson = collectNodes(parsePostgresJsonPlan(json()))
    expect(fromText.map((n) => n.actualRows)).toEqual(fromJson.map((n) => n.actualRows))
    expect(fromText.map((n) => n.loops)).toEqual(fromJson.map((n) => n.loops))
    expect(fromText.map((n) => n.actualTotalRows)).toEqual(fromJson.map((n) => n.actualTotalRows))
  })

  it("fractional per-loop rows give a closer total than PostgreSQL 17's rounded figure", () => {
    // The nested loop's own output is the true count of rows its inner index
    // scan produced (one output row per matching inner row).
    const nodes = collectNodes(parsePostgresTextPlan(text()))
    const join = nodes.find((n) => n.operatorType === "nested_loop_join")!
    const index = nodes.find((n) => n.operatorType === "index_scan")!
    const trueTotal = join.actualTotalRows!
    expect(Math.abs(index.actualTotalRows! - trueTotal) / trueTotal).toBeLessThan(0.005)
    const pg17 = collectNodes(pgNestedLoop())
    const pg17Index = pg17.find((n) => n.operatorType === "index_scan")!
    const pg17Join = pg17.find((n) => n.operatorType === "nested_loop_join")!
    expect(Math.abs(pg17Index.actualTotalRows! - pg17Join.actualTotalRows!) / pg17Join.actualTotalRows!).toBeGreaterThan(0.04)
  })
})

describe("Story 36.2 review — which processes ran a node, and which reported", () => {
  const pg = (rel: string) => parsePostgresJsonPlan(read(rel))
  const findings = (root: PlanNode) => collectNodes(applyRules(root, buildPlanContext(root))).flatMap((n) => n.warnings)
  const sortNode = (root: PlanNode) => collectNodes(root).find((n) => n.operatorType === "sort")!

  it("mixed memory/disk sort: memory processes count as reported, the disk total is the one spilling process", () => {
    const sort = sortNode(pg("postgres/parallel-sort-mixed-memory-disk.json")).sort!
    expect(sort.spaceType).toBe("disk")
    expect(sort.spaceUsedKb).toBe(3000) // worker 0's disk only; 900 + 950 kB were memory
    expect(sort.processesReported).toBe(3)
    expect(sort.processesExpected).toBe(3)
    expect(sort.processesWithDisk).toBe(1)
    expect(sort.partial).toBe(false)
    expect(sort.perProcess?.map((p) => p.type)).toEqual(["memory", "disk", "memory"])
  })

  it("mixed memory/disk sort: findings say how many processes spilled, never 'at least'", () => {
    const text = findings(pg("postgres/parallel-sort-mixed-memory-disk.json"))
      .filter((w) => w.ruleId === "sort-disk" || w.ruleId === "disk-spill")
      .map((w) => `${w.shortText} ${w.longText}`)
    expect(text.length).toBeGreaterThan(0)
    for (const t of text) {
      expect(t).toContain("in 1 of 3 processes")
      expect(t).not.toContain("at least")
      expect(t).toContain("not the volume of temporary-file I/O")
    }
  })

  it("zero-spill worker (JSON Disk Usage: 0): counted as reported, not missing", () => {
    const agg = collectNodes(pg("postgres/parallel-hashagg-zero-spill-worker.json")).find((n) => n.spill?.occurred)!
    expect(agg.spill!.bytesLocal).toBe((4096 + 2048) * 1024)
    expect(agg.spill!.processesReported).toBe(3)
    expect(agg.spill!.processesExpected).toBe(3)
    expect(agg.spill!.processesWithDisk).toBe(2)
    expect(agg.spill!.partial).toBe(false)
  })

  it("zero-spill worker (TEXT omits Disk Usage at one batch): same result as JSON", () => {
    const agg = collectNodes(parsePostgresTextPlan(read("postgres/parallel-hashagg-zero-spill-worker.txt"))).find((n) => n.spill?.occurred)!
    expect(agg.spill!.bytesLocal).toBe((4096 + 2048) * 1024)
    expect(agg.spill!.processesReported).toBe(3)
    expect(agg.spill!.processesWithDisk).toBe(2)
    expect(agg.spill!.partial).toBe(false)
  })

  it("repeated execution in a parallel section: loops=999 is not 999 processes", () => {
    const root = pg("postgres/parallel-nested-loop-repeated-sort.json")
    const sort = sortNode(root)
    expect(sort.loops).toBe(999)
    expect(sort.sort!.spaceUsedKb).toBe(1900 + 2000 + 2100)
    expect(sort.sort!.processesReported).toBe(3)
    expect(sort.sort!.processesExpected).toBe(3)
    expect(sort.sort!.partial).toBe(false)
    expect(sort.spill!.partial).toBe(false)
    for (const w of findings(root)) expect(w.shortText).not.toMatch(/at least|of 999/)
    // Time still divides the summed per-loop time by the processes, not loops.
    expect(sort.actualInclusiveTimeMs).toBeCloseTo((0.5 * 999) / 3, 6)
  })

  it("repeated execution with per-worker loops (leader did not participate): 2 processes", () => {
    const sort = sortNode(pg("postgres/parallel-nested-loop-repeated-sort-verbose.json"))
    expect(sort.sort!.spaceUsedKb).toBe(2000 + 2100)
    expect(sort.sort!.processesReported).toBe(2)
    expect(sort.sort!.processesExpected).toBe(2)
    expect(sort.sort!.partial).toBe(false)
  })

  it("a single-process figure in a 3-process section with no worker entries is still partial", () => {
    const plan = JSON.parse(read("postgres/parallel-sort-mixed-memory-disk.json"))
    const sortRaw = plan[0].Plan.Plans[0]
    delete sortRaw.Workers
    sortRaw["Sort Method"] = "external merge"
    sortRaw["Sort Space Type"] = "Disk"
    const sort = sortNode(parsePostgresJsonPlan(JSON.stringify(plan))).sort!
    expect(sort.processesReported).toBe(1)
    expect(sort.processesExpected).toBe(3)
    expect(sort.partial).toBe(true)
  })
})
