import { describe, expect, it } from "vitest"
import { parseSqlServerShowplanXml } from "../parseShowplanXml"
import { PlanParseError, collectNodes } from "../../normalize"
import { loadFixture } from "./testUtils"

const collect = collectNodes

describe("parseSqlServerShowplanXml", () => {
  it("parses a simple scan and maps standard RelOp fields", () => {
    const result = parseSqlServerShowplanXml(loadFixture("default-namespace-scan.xml"))
    expect(result.statements).toHaveLength(1)
    const [stmt] = result.statements
    expect(stmt.statementText).toBe("SELECT * FROM Orders")
    expect(stmt.statementId).toBe("1")
    const root = stmt.root
    expect(root.engine).toBe("sqlserver")
    expect(root.rawOperatorLabel).toBe("Table Scan")
    expect(root.operatorType).toBe("seq_scan")
    expect(root.estimatedRows).toBe(100)
    expect(root.estimatedCost).toBe(0.5)
    expect(root.actualRows).toBe(98)
    expect(root.loops).toBe(1)
    expect(root.actualTimeMs).toBe(12)
    expect(root.attributes["Object.Table"]).toBe("[Orders]")
    expect(root.attributes["Object.Database"]).toBe("[MyDb]")
  })

  it("parses identically regardless of default vs prefixed namespace declaration", () => {
    const viaDefault = parseSqlServerShowplanXml(loadFixture("default-namespace-scan.xml"))
    const viaPrefixed = parseSqlServerShowplanXml(loadFixture("prefixed-namespace-scan.xml"))
    expect(viaPrefixed.statements[0].root.rawOperatorLabel).toBe(
      viaDefault.statements[0].root.rawOperatorLabel,
    )
    expect(viaPrefixed.statements[0].root.operatorType).toBe(viaDefault.statements[0].root.operatorType)
    expect(viaPrefixed.statements[0].root.actualRows).toBe(viaDefault.statements[0].root.actualRows)
  })

  it("finds ShowPlanXML wrapped inside Extended Events XML, not at the document root", () => {
    const result = parseSqlServerShowplanXml(loadFixture("extended-events-wrapped.xml"))
    expect(result.statements).toHaveLength(1)
    expect(result.statements[0].root.rawOperatorLabel).toBe("Table Scan")
  })

  it("reconstructs a Nested Loops join with Index Seek + Key Lookup children", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const root = result.statements[0].root
    expect(root.rawOperatorLabel).toBe("Nested Loops")
    expect(root.operatorType).toBe("nested_loop_join")
    expect(root.children).toHaveLength(2)
    expect(root.children[0].operatorType).toBe("index_seek")
    expect(root.children[1].operatorType).toBe("key_lookup")
    expect(root.children[1].loops).toBe(5) // ActualExecutions
  })

  it("normalizes join.logicalType from LogicalOp text", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    expect(result.statements[0].root.join?.logicalType).toBe("left_outer")
  })

  it("promotes index.type from the Object element's IndexKind attribute", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const root = result.statements[0].root
    expect(root.children[0].index?.type).toBe("nonclustered")
    expect(root.children[0].index?.name).toBe("[IX_Orders_CustomerId]")
    expect(root.children[1].index?.type).toBe("clustered")
    expect(root.children[1].index?.name).toBe("[PK_Orders]")
    // The join itself (Nested Loops) has no Object of its own — confirms
    // findNearestDescendant doesn't cross into a child RelOp's subtree and
    // leak one child's index onto the parent (docs/11-manual-testing-gaps-
    // episode8.md's open index-name item).
    expect(root.index).toBeUndefined()
  })

  // Same open item, harder case: a DML operator (Update/Insert/Delete/Merge)
  // nests its own Object as a SIBLING of a child RelOp under one wrapper
  // element, rather than Object being the child RelOp's only detail content
  // (as in the Index Seek/Key Lookup fixture above). This is the shape most
  // likely to leak one node's index onto the other if the RelOp boundary
  // check were ever off by one level.
  it("attributes each of an Update's own index and its source seek's index correctly, without cross-contamination", () => {
    const result = parseSqlServerShowplanXml(loadFixture("update-with-source-seek.xml"))
    const root = result.statements[0].root
    expect(root.rawOperatorLabel).toBe("Clustered Index Update")
    expect(root.index?.name).toBe("[PK_Orders]")
    expect(root.index?.type).toBe("clustered")

    expect(root.children).toHaveLength(1)
    const seek = root.children[0]
    expect(seek.rawOperatorLabel).toBe("Index Seek")
    expect(seek.index?.name).toBe("[IX_Orders_CustomerId]")
    expect(seek.index?.type).toBe("nonclustered")
  })

  it("extracts predicate.indexCondition from SeekPredicates and predicate.filter from Predicate", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const root = result.statements[0].root
    expect(root.children[0].predicate?.indexCondition).toContain("CustomerId]=(42)")
    expect(root.children[1].predicate?.filter).toContain("Status]='active'")
  })

  // Real bug found manually verifying seek-predicate capture: SeekPredicates
  // emits one ScalarOperator PER seek column, unlike Predicate/Filter's one
  // pre-combined string — the naive "first ScalarString found" approach
  // silently dropped every column after the first on a composite seek.
  it("captures every column of a composite (multi-column) index seek, not just the first", () => {
    const result = parseSqlServerShowplanXml(loadFixture("composite-index-seek.xml"))
    const condition = result.statements[0].root.predicate?.indexCondition
    expect(condition).toContain("CustomerId]=(42)")
    expect(condition).toContain("OrderDate]=('2024-01-01')")
  })

  // implicit-conversion rule support: CONVERT_IMPLICIT inside a Hash
  // Match's own HashKeysBuild/HashKeysProbe is promoted to an attribute
  // (never predicate.joinCondition, which is shown to users verbatim
  // elsewhere and must stay an honest, clean condition string).
  it("promotes CONVERT_IMPLICIT found in HashKeysBuild/HashKeysProbe to an attribute on the join node", () => {
    const result = parseSqlServerShowplanXml(loadFixture("implicit-conversion.xml"))
    const root = result.statements[0].root
    expect(root.rawOperatorLabel).toBe("Hash Match")
    expect(root.attributes["Join Key Implicit Conversion"]).toContain("CONVERT_IMPLICIT(int,")
  })

  it("never crosses into a child RelOp's own HashKeysBuild/Predicate/SeekPredicates when scanning join keys", () => {
    // The join node's own "Join Key Implicit Conversion" attribute must
    // contain ONLY its own HashKeysBuild/Probe text — not also pick up the
    // conversions inside its children's SeekPredicates/Predicate, which
    // would prove findNearestDescendant's RelOp boundary was bypassed.
    const result = parseSqlServerShowplanXml(loadFixture("implicit-conversion.xml"))
    const root = result.statements[0].root
    const joinKeyAttr = root.attributes["Join Key Implicit Conversion"]
    expect(joinKeyAttr).not.toContain("OrderCode")
    expect(joinKeyAttr).not.toContain("StatusCode")
  })

  it("extracts CONVERT_IMPLICIT inside a child's own SeekPredicates and Predicate independently of the parent join's key conversion", () => {
    const result = parseSqlServerShowplanXml(loadFixture("implicit-conversion.xml"))
    const [seekChild, scanChild] = result.statements[0].root.children
    expect(seekChild.predicate?.indexCondition).toContain("CONVERT_IMPLICIT(varchar(50)")
    expect(scanChild.predicate?.filter).toContain("CONVERT_IMPLICIT(varchar(20)")
  })

  it("leaves the Join Key Implicit Conversion attribute unset when no join key needed a conversion", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    expect(result.statements[0].root.attributes["Join Key Implicit Conversion"]).toBeUndefined()
  })

  // memory-grant rule support: MemoryGrantInfo is a QueryPlan-level (not
  // per-node) fact, promoted onto the root node's own memoryGrant field —
  // same pattern as DegreeOfParallelism/NonParallelPlanReason.
  it("promotes MemoryGrantInfo's KB figures and memory grant feedback marker onto the root node", () => {
    const result = parseSqlServerShowplanXml(loadFixture("memory-grant-excessive.xml"))
    const root = result.statements[0].root
    expect(root.memoryGrant).toEqual({
      requestedKb: 1_048_576,
      grantedKb: 1_048_576,
      desiredKb: 1_048_576,
      requiredKb: 1_024,
      maxUsedKb: 71_680,
      feedbackAdjusted: "YesStable",
    })
  })

  it("leaves root.memoryGrant entirely undefined when no MemoryGrantInfo element exists at all", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    expect(result.statements[0].root.memoryGrant).toBeUndefined()
  })

  it("never fabricates a memory grant feedback marker when the attribute is genuinely absent", () => {
    const result = parseSqlServerShowplanXml(loadFixture("memory-grant-pressure.xml"))
    expect(result.statements[0].root.memoryGrant?.feedbackAdjusted).toBeUndefined()
    // The other MemoryGrantInfo figures on this same fixture ARE present —
    // proves the missing feedback marker isn't just the whole element
    // failing to parse.
    expect(result.statements[0].root.memoryGrant?.grantedKb).toBe(4_096)
  })

  it("promotes io.bufferHits/bufferReads (derived from logical/physical reads) with an approximate cacheHitRatio", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const seek = result.statements[0].root.children[0]
    expect(seek.io?.bufferReads).toBe(2)
    expect(seek.io?.bufferHits).toBe(10) // 12 logical - 2 physical
    expect(seek.io?.cacheHitRatio).toBeCloseTo(10 / 12)
  })

  it("promotes ActualReadAheads to io.readAheads, separate from bufferReads", () => {
    const result = parseSqlServerShowplanXml(loadFixture("read-ahead-heavy-scan.xml"))
    const root = result.statements[0].root
    expect(root.io?.bufferReads).toBe(500_000) // ActualPhysicalReads, unchanged — read-ahead is a SEPARATE field
    expect(root.io?.readAheads).toBe(499_500)
  })

  it("leaves io.readAheads undefined (not 0) when RunTimeInformation has no ActualReadAheads attribute at all", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const seek = result.statements[0].root.children[0]
    expect(seek.io?.readAheads).toBeUndefined()
  })

  it("derives rowsRemovedByFilter from ActualRowsRead vs ActualRows", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    const keyLookup = result.statements[0].root.children[1]
    expect(keyLookup.rowsRemovedByFilter).toBe(3) // 8 read - 5 returned
  })

  // Episode 28 — table-spool-expensive/index-spool-repeated rule support.
  it("promotes ActualRebinds/ActualRewinds onto the node", () => {
    const result = parseSqlServerShowplanXml(loadFixture("table-spool-expensive.xml"))
    const spool = result.statements[0].root.children[1]
    expect(spool.rawOperatorLabel).toBe("Table Spool")
    expect(spool.rebinds).toBe(19_999)
    expect(spool.rewinds).toBe(0)
  })

  it("leaves rebinds/rewinds undefined when the fixture carries neither attribute", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    expect(result.statements[0].root.rebinds).toBeUndefined()
    expect(result.statements[0].root.rewinds).toBeUndefined()
  })

  // Episode 28 — adaptive-join rule support.
  it("normalizes 'Adaptive Join' to operatorType adaptive_join and preserves both candidate children", () => {
    const result = parseSqlServerShowplanXml(loadFixture("adaptive-join.xml"))
    const root = result.statements[0].root
    expect(root.operatorType).toBe("adaptive_join")
    expect(root.children).toHaveLength(2)
    expect(root.children[0].rawOperatorLabel).toBe("Hash Match")
    expect(root.children[1].rawOperatorLabel).toBe("Nested Loops")
  })

  // Episode 28 — execution-mode rule support: ActualExecutionMode needs no
  // new parser code at all, it's already captured by the generic RelOp
  // attribute pass-through.
  it("captures ActualExecutionMode via the generic attribute pass-through, with no dedicated parsing", () => {
    const result = parseSqlServerShowplanXml(loadFixture("exchange-data-movement.xml"))
    expect(result.statements[0].root.attributes["ActualExecutionMode"]).toBe("Batch")
  })

  it("disambiguates Hash Match into hash_join via LogicalOp", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    const root = result.statements[0].root
    expect(root.rawOperatorLabel).toBe("Hash Match")
    expect(root.operatorType).toBe("hash_join")
    expect(root.children).toHaveLength(2)
    expect(root.children.map((c) => c.attributes["Object.Table"])).toEqual(["[Orders]", "[Customers]"])
  })

  it("reconstructs Merge Join over a Sort", () => {
    const result = parseSqlServerShowplanXml(loadFixture("merge-join-and-sort.xml"))
    const root = result.statements[0].root
    expect(root.operatorType).toBe("merge_join")
    expect(root.children[0].operatorType).toBe("sort")
    expect(root.children[0].children[0].operatorType).toBe("seq_scan")
    expect(root.children[1].operatorType).toBe("index_scan")
  })

  it("aggregates per-thread parallel data and labels it as cumulated across threads", () => {
    const result = parseSqlServerShowplanXml(loadFixture("parallelism-multi-thread.xml"))
    const root = result.statements[0].root
    expect(root.operatorType).toBe("gather")
    const scan = root.children[0]
    expect(scan.attributes["Threads"]).toBe(3)
    expect(scan.attributes["Actual Time Is Cumulated Across Threads"]).toBe("true")
    expect(scan.actualRows).toBe(6667 + 6667 + 6666)
    expect(scan.actualTimeMs).toBe(38 + 41 + 39)
  })

  it("promotes parallel.workersLaunched and derives an approximate per-execution time from the thread count", () => {
    const result = parseSqlServerShowplanXml(loadFixture("parallelism-multi-thread.xml"))
    const scan = result.statements[0].root.children[0]
    expect(scan.parallel?.workersLaunched).toBe(3)
    const totalMs = 38 + 41 + 39
    expect(scan.actualTimePerExecutionMs).toBeCloseTo(totalMs / 3)
  })

  it("promotes parallel.perWorker from each real RunTimeCountersPerThread entry (never a synthetic split)", () => {
    const result = parseSqlServerShowplanXml(loadFixture("parallelism-multi-thread.xml"))
    const scan = result.statements[0].root.children[0]
    expect(scan.parallel?.perWorker).toEqual([
      { label: "Thread 1", rows: 6667, timeMs: 38 },
      { label: "Thread 2", rows: 6667, timeMs: 41 },
      { label: "Thread 3", rows: 6666, timeMs: 39 },
    ])
  })

  it("leaves parallel.perWorker undefined for a single-thread (non-parallel) node", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    const scan = result.statements[0].root.children[0]
    expect(scan.parallel).toBeUndefined()
  })

  it("sets actualTimePerExecutionMs equal to actualTimeMs when there's no parallelism or looping", () => {
    const result = parseSqlServerShowplanXml(loadFixture("default-namespace-scan.xml"))
    const root = result.statements[0].root
    expect(root.actualTimePerExecutionMs).toBe(root.actualTimeMs)
  })

  it("does not crash when RunTimeInformation is entirely absent (estimated plan)", () => {
    const result = parseSqlServerShowplanXml(loadFixture("estimated-plan-only.xml"))
    const root = result.statements[0].root
    expect(root.actualRows).toBeUndefined()
    expect(root.actualTimeMs).toBeUndefined()
    expect(root.loops).toBeUndefined()
    expect(root.estimatedRows).toBe(100)
  })

  // Gaps 2/3 from docs/11-manual-testing-gaps-episode8.md: reproduces the
  // actual plan XML from manual testing (a 16-way-parallel, 16-node-deep
  // estimated plan) rather than guessing at a fix. Confirms both "gaps" were
  // data-source limitations, not parser or UI bugs — see that doc's
  // resolution notes for gaps 2 and 3.
  it("passes a genuinely large/deep parallel plan's every node through with no actual-run fields, and its already-truncated statement text unmodified (Gaps 2 & 3 repro)", () => {
    const result = parseSqlServerShowplanXml(loadFixture("real-world-large-parallel-estimated.xml"))
    const [stmt] = result.statements

    // Gap 2: the source XML's own StatementText attribute already ends in
    // "..." — the parser must not alter it further (no extra truncation,
    // no crash on the ellipsis), confirming the missing text was never in
    // the pasted data to begin with, not a client-side bug.
    expect(stmt.statementText).toBe("SELECT ENTERPRISE_MASSIVE_ANALYTICS...")

    // Gap 3: this plan has no RunTimeInformation anywhere in the XML (an
    // estimated, never-executed plan) despite being real, large, and
    // parallel — every single node's actual-run fields must be correctly
    // absent, not just the root's, confirming the gap-row behavior holds at
    // realistic scale/shape, not just on a single-node toy fixture.
    const allNodes = collect(stmt.root)
    expect(allNodes.length).toBeGreaterThan(10)
    for (const node of allNodes) {
      expect(node.actualRows).toBeUndefined()
      expect(node.actualTimeMs).toBeUndefined()
      expect(node.loops).toBeUndefined()
    }
  })

  it("detects multiple statements in one batch and surfaces both, not just the first", () => {
    const result = parseSqlServerShowplanXml(loadFixture("multi-statement-batch.xml"))
    expect(result.statements).toHaveLength(2)
    expect(result.statements[0].statementText).toBe("SELECT * FROM Orders")
    expect(result.statements[1].statementText).toBe("SELECT * FROM Customers")
    expect(result.statements[1].root.rawOperatorLabel).toBe("Clustered Index Scan")
  })

  it("promotes a tempdb spill (Warnings/SpillToTempDb) to an easily-checkable attribute and spill.occurred", () => {
    const result = parseSqlServerShowplanXml(loadFixture("sort-spill-to-tempdb.xml"))
    const root = result.statements[0].root
    expect(root.operatorType).toBe("sort")
    expect(root.attributes["Spill Occurred"]).toBe("true")
    expect(root.attributes["Spill Level"]).toBe(1)
    expect(root.spill?.occurred).toBe(true)
    expect(root.spill?.detail).toBe("spill level 1")
  })

  it("does not flag a spill when none occurred", () => {
    const result = parseSqlServerShowplanXml(loadFixture("default-namespace-scan.xml"))
    expect(result.statements[0].root.attributes["Spill Occurred"]).toBeUndefined()
    expect(result.statements[0].root.spill).toBeUndefined()
  })

  it("surfaces missing-index recommendations as a distinct, structured section", () => {
    const result = parseSqlServerShowplanXml(loadFixture("missing-index-recommendation.xml"))
    const [stmt] = result.statements
    expect(stmt.missingIndexes).toHaveLength(1)
    const [rec] = stmt.missingIndexes
    expect(rec.impact).toBe(99.5)
    expect(rec.table).toBe("[Orders]")
    expect(rec.equalityColumns).toEqual(["[CustomerId]"])
    expect(rec.includedColumns).toEqual(["[Total]"])
  })

  // Episode 29, Story 29.1.
  it("surfaces ParameterList's compiled vs. runtime values as a distinct, structured section", () => {
    const result = parseSqlServerShowplanXml(loadFixture("parameter-list.xml"))
    const [stmt] = result.statements
    expect(stmt.parameters).toEqual([
      { name: "@CustomerId", compiledValue: "1", runtimeValue: "42" },
      { name: "@Status", compiledValue: "'new'", runtimeValue: "'active'" },
    ])
  })

  it("returns an empty parameters array when no ParameterList element exists", () => {
    const result = parseSqlServerShowplanXml(loadFixture("hash-join.xml"))
    expect(result.statements[0].parameters).toEqual([])
  })

  it("falls back to 'unknown' operatorType for an unmapped PhysicalOp, without throwing", () => {
    const xml = `<?xml version="1.0"?>
<ShowPlanXML xmlns="http://schemas.microsoft.com/sqlserver/2004/07/showplan">
  <BatchSequence><Batch><Statements>
    <StmtSimple StatementText="X" StatementId="1">
      <QueryPlan>
        <RelOp NodeId="0" PhysicalOp="Something Brand New" EstimateRows="1" EstimatedTotalSubtreeCost="1" />
      </QueryPlan>
    </StmtSimple>
  </Statements></Batch></BatchSequence>
</ShowPlanXML>`
    const result = parseSqlServerShowplanXml(xml)
    expect(result.statements[0].root.operatorType).toBe("unknown")
    expect(result.statements[0].root.rawOperatorLabel).toBe("Something Brand New")
  })

  it("throws EMPTY_INPUT on empty/whitespace-only input", () => {
    try {
      parseSqlServerShowplanXml("   \n  ")
      expect.unreachable()
    } catch (err) {
      expect((err as PlanParseError).code).toBe("EMPTY_INPUT")
    }
  })

  it("throws TRUNCATED_INPUT for a paste cut off mid-tag, without echoing raw content", () => {
    try {
      parseSqlServerShowplanXml(loadFixture("truncated-plan.xml"))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(PlanParseError)
      const e = err as PlanParseError
      expect(e.code).toBe("TRUNCATED_INPUT")
      expect(e.message).not.toContain("Table Scan")
    }
  })

  it("throws INVALID_XML for malformed/mismatched-tag XML, without echoing raw content", () => {
    try {
      parseSqlServerShowplanXml(loadFixture("malformed-mismatched-tags.xml"))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(PlanParseError)
      const e = err as PlanParseError
      expect(e.code).toBe("INVALID_XML")
      expect(e.message).not.toContain("Table Scan")
    }
  })

  it("throws NOT_A_PLAN for well-formed XML that isn't a Showplan document", () => {
    try {
      parseSqlServerShowplanXml(loadFixture("non-plan-xml.xml"))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(PlanParseError)
      expect((err as PlanParseError).code).toBe("NOT_A_PLAN")
    }
  })

  // Episode 23, Story 23.2
  it("captures the QueryPlan's DegreeOfParallelism/NonParallelPlanReason onto the ROOT node's own parallel field, not per-node", () => {
    const result = parseSqlServerShowplanXml(loadFixture("parallel-shortfall-with-reason.xml"))
    const root = result.statements[0].root
    expect(root.parallel?.compiledDegreeOfParallelism).toBe(8)
    expect(root.parallel?.nonParallelPlanReason).toBe("NoParallelDueToRowsetOverhead")
    // A non-root child node never carries these query-level fields.
    for (const child of root.children) {
      expect(child.parallel?.compiledDegreeOfParallelism).toBeUndefined()
    }
  })

  it("leaves root.parallel entirely undefined when the QueryPlan has neither attribute", () => {
    const result = parseSqlServerShowplanXml(loadFixture("seek-and-key-lookup.xml"))
    expect(result.statements[0].root.parallel?.compiledDegreeOfParallelism).toBeUndefined()
    expect(result.statements[0].root.parallel?.nonParallelPlanReason).toBeUndefined()
  })

  it("gives every node in every fixture a stable id and non-empty children array", () => {
    for (const fixture of [
      "default-namespace-scan.xml",
      "seek-and-key-lookup.xml",
      "hash-join.xml",
      "merge-join-and-sort.xml",
      "parallelism-multi-thread.xml",
    ]) {
      const result = parseSqlServerShowplanXml(loadFixture(fixture))
      for (const node of collect(result.statements[0].root)) {
        expect(node.id).toBeTruthy()
        expect(Array.isArray(node.children)).toBe(true)
        expect(node.warnings).toEqual([])
      }
    }
  })

  // Episode 36, Story 36.1 — shapes only a real capture showed.
  describe("real captured plans (scripts/capture-samples/sqlserver)", () => {
    it("recognises a key lookup written as Clustered Index Seek + IndexScan Lookup=1", () => {
      const root = parseSqlServerShowplanXml(loadFixture("captured-correlated-filter-key-lookup.xml")).statements[0].root
      const lookup = collect(root).find((n) => n.operatorType === "key_lookup")
      expect(lookup?.rawOperatorLabel).toBe("Key Lookup (Clustered)")
      expect(lookup?.attributes["PhysicalOp"]).toBe("Clustered Index Seek")
      expect(lookup?.loops).toBeGreaterThan(1000)
    })

    it("reads ActualExecutionMode from the per-thread counters", () => {
      const root = parseSqlServerShowplanXml(loadFixture("captured-parallel-hash-aggregate.xml")).statements[0].root
      const hash = collect(root).find((n) => n.rawOperatorLabel === "Hash Match")
      expect(hash?.attributes["ActualExecutionMode"]).toBe("Batch")
      expect(root.attributes["ActualExecutionMode"]).toBe("Row")
    })
  })
})

