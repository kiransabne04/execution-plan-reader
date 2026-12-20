// Episode 36, Story 36.2 — one place that turns each engine's raw
// row/loop/time figures into numbers that can be compared across nodes.
//
// The engines report these figures on different bases, and reading them
// as if they were the same produced wrong diagnoses (all four confirmed
// against real captured plans, `src/fixtures/*/captured/`):
//
// - Postgres reports `Actual Total Time`/`Actual Rows` as a per-loop
//   average. A node's real inclusive time is `time × loops`. Inside a
//   parallel Gather/Gather Merge, `loops` also counts the participating
//   processes, which run at the same time, so wall-clock time is
//   `time × loops ÷ processes`.
// - SQL Server reports `ActualElapsedms` per thread, already summed over
//   every execution. Threads run at the same time, so the slowest thread,
//   not the sum, approximates wall-clock time.
// - SQL Server row-mode operators report time INCLUDING their children;
//   batch-mode operators report only their OWN time.
// - SQL Server's `EstimateRows` is per execution, while `ActualRows` covers
//   every execution. SSMS's own "Estimated Number of Rows for All
//   Executions" multiplies by the estimated execution count
//   (`EstimateRebinds + EstimateRewinds + 1`); this file uses the same
//   definition so a comparison is like-for-like.
//
// Everything here is an approximation of wall-clock time and is labelled
// that way wherever it is shown. Snowflake reports no per-node elapsed time
// at all (field catalog §7), so its time fields stay undefined.

import { collectNodes, type PlanNode } from "./normalize"

const PG_GATHER_TYPES = new Set(["gather", "gather_merge"])

function finite(n: number | undefined): n is number {
  return n !== undefined && Number.isFinite(n)
}

function numberAttr(node: PlanNode, key: string): number | undefined {
  const raw = node.attributes[key]
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : undefined
  return finite(n) ? n : undefined
}

/** A Postgres CTE body hangs off the node that declares it, but its time is
 * spent (and counted) inside each CTE Scan that reads it — so it must not
 * also be subtracted from the declaring node. */
function isPostgresCteBody(node: PlanNode): boolean {
  const name = node.attributes["Subplan Name"]
  return typeof name === "string" && name.startsWith("CTE ")
}

/** Number of processes that ran the parallel part under a Gather. The
 * Gather's first child is started once per process per Gather execution, so
 * its loop count divided by the Gather's own loop count (a rescanned Gather
 * runs again) is the process count; capped at launched workers plus the
 * leader when that is known. Never below 1. */
function postgresProcessCount(gather: PlanNode): number {
  const launched = gather.parallel?.workersLaunched
  const maxProcesses = finite(launched) && launched >= 0 ? launched + 1 : undefined
  const firstChild = gather.children.find((c) => c.role === "main") ?? gather.children[0]
  const childLoops = firstChild?.loops
  const gatherLoops = finite(gather.loops) && gather.loops >= 1 ? gather.loops : 1
  if (finite(childLoops) && childLoops >= 1) {
    const perExecution = Math.max(1, Math.round(childLoops / gatherLoops))
    return maxProcesses !== undefined ? Math.min(perExecution, maxProcesses) : perExecution
  }
  return maxProcesses ?? 1
}

function workerLoopEntries(node: PlanNode): number[] | undefined {
  const raw = node.attributes["Workers"]
  if (typeof raw !== "string") return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return undefined
    const loops = parsed.map((w) => (typeof w === "object" && w !== null ? (w as Record<string, unknown>)["Actual Loops"] : undefined))
    return loops.length > 0 && loops.every((l): l is number => typeof l === "number" && Number.isFinite(l)) ? loops : undefined
  } catch {
    return undefined
  }
}

/** How many processes ran this node inside a parallel section — which is
 * NOT its loop count: the inner side of a nested loop runs once per outer
 * row in every process (`loops` = 3,000 with 3 processes). When PostgreSQL
 * gives per-worker loops (VERBOSE, or any worker block with timing), the
 * leader ran the node if the node's total loops exceed the workers' sum.
 * Otherwise every process in the section is assumed to have run it, unless
 * the node ran fewer times than there are processes. */
export function postgresParticipatingProcesses(node: PlanNode, sectionProcesses: number): number {
  const totalLoops = finite(node.loops) && node.loops > 0 ? node.loops : 1
  const workerLoops = workerLoopEntries(node)
  if (workerLoops) {
    const workersRan = workerLoops.filter((l) => l > 0).length
    const leaderRan = totalLoops - workerLoops.reduce((a, b) => a + b, 0) > 0 ? 1 : 0
    return Math.max(1, workersRan + leaderRan)
  }
  return Math.max(1, Math.min(sectionProcesses, totalLoops))
}

/** Sort and spill figures are summed over the processes that reported one
 * (`extendedFields.ts`), counting a process that reported an in-memory sort
 * or 0 kB of disk as reported. When fewer reported than ran the node — e.g.
 * PostgreSQL before 11, which printed only the leader's sort — the sum is a
 * lower bound and is marked partial so every display can say "at least". */
function markPostgresProcessCoverage(node: PlanNode, processes: number): void {
  // A figure with no per-worker entries came from one process (the leader,
  // or the single worker when the leader did not participate).
  if (node.sort?.spaceUsedKb !== undefined) {
    node.sort.processesReported ??= 1
    node.sort.processesExpected = processes
    node.sort.partial = node.sort.processesReported < processes
  }
  if (node.spill?.occurred && node.spill.bytesLocal !== undefined) {
    node.spill.processesReported ??= 1
    node.spill.processesExpected = processes
    node.spill.partial = node.spill.processesReported < processes
  }
  // PostgreSQL reports a parallel hash table's peak memory as the largest
  // single process's peak, not a total.
  if (node.hash?.peakMemoryKb !== undefined) node.hash.peakIsLargestProcess = true
}

function annotatePostgres(node: PlanNode, divisor: number, seen: Set<string>): void {
  if (seen.has(node.id)) return
  seen.add(node.id)

  const loops = finite(node.loops) && node.loops > 0 ? node.loops : 1
  if (finite(node.actualTimeMs)) node.actualInclusiveTimeMs = (node.actualTimeMs * loops) / divisor
  if (finite(node.actualRows)) node.actualTotalRows = node.actualRows * loops

  if (divisor > 1) markPostgresProcessCoverage(node, postgresParticipatingProcesses(node, divisor))

  const childDivisor = PG_GATHER_TYPES.has(node.operatorType) ? postgresProcessCount(node) : divisor
  for (const child of node.children) annotatePostgres(child, childDivisor, seen)

  if (node.actualInclusiveTimeMs !== undefined) {
    const childTime = node.children
      .filter((c) => !isPostgresCteBody(c))
      .reduce((sum, c) => sum + (c.actualInclusiveTimeMs ?? 0), 0)
    node.actualSelfTimeMs = Math.max(0, node.actualInclusiveTimeMs - childTime)
  }
}

function sqlServerWallClockMs(node: PlanNode): number | undefined {
  const threadTimes = (node.parallel?.perWorker ?? []).map((w) => w.timeMs).filter(finite)
  if (threadTimes.length > 0) return Math.max(...threadTimes)
  return finite(node.actualTimeMs) ? node.actualTimeMs : undefined
}

function annotateSqlServer(node: PlanNode, seen: Set<string>): void {
  if (seen.has(node.id)) return
  seen.add(node.id)
  for (const child of node.children) annotateSqlServer(child, seen)

  if (finite(node.actualRows)) node.actualTotalRows = node.actualRows

  const reported = sqlServerWallClockMs(node)
  const timedChildren = node.children.filter((c) => c.actualInclusiveTimeMs !== undefined)
  const childTime = timedChildren.reduce((sum, c) => sum + (c.actualInclusiveTimeMs ?? 0), 0)
  if (reported === undefined) {
    // Some operators (commonly a top-level Compute Scalar) carry no runtime
    // counters at all. Their subtree's time is still known from below; their
    // own time is not, so self time stays undefined rather than a guessed 0.
    if (timedChildren.length > 0) node.actualInclusiveTimeMs = childTime
    return
  }
  if (node.attributes["ActualExecutionMode"] === "Batch") {
    node.actualSelfTimeMs = reported
    node.actualInclusiveTimeMs = reported + childTime
  } else {
    node.actualInclusiveTimeMs = reported
    node.actualSelfTimeMs = Math.max(0, reported - childTime)
  }
}

/** Fills `actualInclusiveTimeMs`, `actualSelfTimeMs` and `actualTotalRows`
 * on every node of a freshly parsed tree.
 * Called once by each parser entry point; idempotent. */
export function annotateExecutionTotals(root: PlanNode): PlanNode {
  if (root.engine === "postgres") annotatePostgres(root, 1, new Set())
  else if (root.engine === "sqlserver") annotateSqlServer(root, new Set())
  else {
    for (const node of collectNodes(root)) {
      if (finite(node.actualRows)) node.actualTotalRows = node.actualRows
    }
  }
  return root
}

/** Approximate wall-clock time spent in this node and everything under it,
 * across all loops/threads. Falls back to the raw reported figure for a
 * node that was never annotated (hand-built test trees). */
export function inclusiveTimeMs(node: PlanNode): number | undefined {
  return node.actualInclusiveTimeMs ?? node.actualTimeMs
}

/** Approximate wall-clock time spent in this node alone. The fallback for an
 * unannotated node is the old raw subtraction, floored at 0. */
export function selfTimeMs(node: PlanNode): number | undefined {
  if (node.actualSelfTimeMs !== undefined) return node.actualSelfTimeMs
  if (node.actualTimeMs === undefined) return undefined
  const childrenTotal = node.children.reduce((sum, child) => sum + (child.actualTimeMs ?? 0), 0)
  return Math.max(0, node.actualTimeMs - childrenTotal)
}

/** Rows this node produced across every loop/execution. */
export function totalActualRows(node: PlanNode): number | undefined {
  return node.actualTotalRows ?? node.actualRows
}

export interface ComparableRowCounts {
  estimated: number
  actual: number
  /** What both numbers count, so a finding can say it plainly. */
  basis: "per-loop" | "all-executions" | "as-reported"
  /** SQL Server only, when > 1: the estimated execution count used. */
  estimatedExecutions?: number
}

/** Estimated and actual rows on the same basis, or `undefined` when either
 * side is missing. Postgres reports both per loop; SQL Server's estimate is
 * per execution and its actual covers all executions, so the estimate is
 * scaled by the estimated execution count (SSMS's own definition). */
export function comparableRowCounts(node: PlanNode): ComparableRowCounts | undefined {
  if (!finite(node.estimatedRows) || !finite(node.actualRows)) return undefined
  if (node.engine === "postgres") return { estimated: node.estimatedRows, actual: node.actualRows, basis: "per-loop" }
  if (node.engine === "sqlserver") {
    const rebinds = numberAttr(node, "EstimateRebinds") ?? 0
    const rewinds = numberAttr(node, "EstimateRewinds") ?? 0
    const estimatedExecutions = 1 + Math.max(0, rebinds) + Math.max(0, rewinds)
    if (estimatedExecutions > 1) {
      return {
        estimated: node.estimatedRows * estimatedExecutions,
        actual: node.actualRows,
        basis: "all-executions",
        estimatedExecutions,
      }
    }
  }
  return { estimated: node.estimatedRows, actual: node.actualRows, basis: "as-reported" }
}

export interface OwnIo {
  bufferHits?: number
  bufferReads?: number
  tempReadBlocks?: number
  tempWrittenBlocks?: number
}

const OWN_IO_KEYS = ["bufferHits", "bufferReads", "tempReadBlocks", "tempWrittenBlocks"] as const

/** Story 36.2: the buffer/temp I/O this node did itself. Postgres's BUFFERS
 * figures are cumulative (a node's counts include its children's), so a
 * real captured sort spill showed the same "202 MB of temp I/O" on every
 * one of its six ancestors. For Postgres each figure is the node's own
 * minus its children's (floored at 0, CTE bodies excluded as for time);
 * SQL Server and Snowflake already report per-operator I/O and are
 * returned unchanged. A field the node doesn't report stays undefined. */
export function ownIo(node: PlanNode): OwnIo {
  const io = node.io
  if (!io) return {}
  const result: OwnIo = {}
  for (const key of OWN_IO_KEYS) {
    const value = io[key]
    if (!finite(value)) continue
    if (node.engine !== "postgres") {
      result[key] = value
      continue
    }
    const childTotal = node.children
      .filter((c) => !isPostgresCteBody(c))
      .reduce((sum, c) => sum + (c.io?.[key] ?? 0), 0)
    result[key] = Math.max(0, value - childTotal)
  }
  return result
}
