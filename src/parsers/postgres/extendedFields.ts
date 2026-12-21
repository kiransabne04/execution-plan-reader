// Derives the promoted, normalized sub-fields (predicate/index/join/io/
// spill/parallel/rowsRemovedByFilter/actualTimePerExecutionMs) from a
// node's already-collected raw attributes bag. Shared between the JSON and
// TEXT parsers since both produce attribute keys with the same names by
// design (that's what the parity tests between them assert) — see
// docs/10-node-stats-field-catalog.md, the authoritative source for every
// mapping below.

import { computeCacheHitRatio, normalizeJoinLogicalType, type ParallelInfo, type PlanNode, type ProcessFigure, type SortInfo } from "../normalize"

type Attributes = Record<string, string | number>

function toNumber(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) ? n : undefined
}

function toText(value: string | number | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

export interface ExtendedFields {
  rowsRemovedByFilter?: PlanNode["rowsRemovedByFilter"]
  rowsRemovedByJoinFilter?: PlanNode["rowsRemovedByJoinFilter"]
  heapFetches?: PlanNode["heapFetches"]
  actualTimePerExecutionMs?: PlanNode["actualTimePerExecutionMs"]
  actualStartupTimeMs?: PlanNode["actualStartupTimeMs"]
  startupCost?: PlanNode["startupCost"]
  planWidth?: PlanNode["planWidth"]
  outputColumns?: PlanNode["outputColumns"]
  predicate?: PlanNode["predicate"]
  index?: PlanNode["index"]
  join?: PlanNode["join"]
  io?: PlanNode["io"]
  spill?: PlanNode["spill"]
  pruning?: PlanNode["pruning"]
  parallel?: PlanNode["parallel"]
  sort?: PlanNode["sort"]
  hash?: PlanNode["hash"]
  memoize?: PlanNode["memoize"]
  wal?: PlanNode["wal"]
}

/** `operatorType` (Episode 24) disambiguates the one real per-node key
 * collision in this file: Hash and Memoize nodes both report their own
 * "Peak Memory Usage" under the exact same JSON/TEXT key name — routing by
 * type is the only way to know which sub-object it belongs on, not
 * guessable from the key alone. */
export function derivePostgresExtendedFields(
  attrs: Attributes,
  actualTimeMs: number | undefined,
  operatorType?: string,
): ExtendedFields {
  const filter = toText(attrs["Filter"])
  const indexCondition = toText(attrs["Index Cond"])
  const joinCondition = toText(attrs["Hash Cond"]) ?? toText(attrs["Merge Cond"])
  const predicate =
    filter || indexCondition || joinCondition ? { filter, indexCondition, joinCondition } : undefined

  const indexName = toText(attrs["Index Name"])
  const scanDirection = toText(attrs["Scan Direction"])
  // Postgres doesn't reliably restate the underlying access method (btree/
  // gin/gist/hash) on the plan node itself — an honest gap, not guessed
  // from Node Type (field catalog §2).
  const index = indexName || scanDirection ? { name: indexName, scanDirection } : undefined

  const logicalType = normalizeJoinLogicalType(toText(attrs["Join Type"]))
  const join = logicalType ? { logicalType } : undefined

  const bufferHits = sumDefined(toNumber(attrs["Shared Hit Blocks"]), toNumber(attrs["Local Hit Blocks"]))
  const bufferReads = sumDefined(toNumber(attrs["Shared Read Blocks"]), toNumber(attrs["Local Read Blocks"]))
  // Episode 25 — a page this node dirtied in the buffer cache, and one it
  // itself flushed to make room for another; distinct from the hit/read
  // figures above (field catalog §5, "Buffers" table).
  const bufferDirtied = sumDefined(toNumber(attrs["Shared Dirtied Blocks"]), toNumber(attrs["Local Dirtied Blocks"]))
  const bufferWritten = sumDefined(toNumber(attrs["Shared Written Blocks"]), toNumber(attrs["Local Written Blocks"]))
  const ioReadTimeMs = toNumber(attrs["I/O Read Time"])
  const ioWriteTimeMs = toNumber(attrs["I/O Write Time"])
  // Episode 24, Story 24.6 — temp-file I/O (a sort/hash spill), a distinct
  // concern from the shared-buffer-cache figures above.
  const tempReadBlocks = toNumber(attrs["Temp Read Blocks"])
  const tempWrittenBlocks = toNumber(attrs["Temp Written Blocks"])
  const io =
    bufferHits !== undefined ||
    bufferReads !== undefined ||
    bufferDirtied !== undefined ||
    bufferWritten !== undefined ||
    ioReadTimeMs !== undefined ||
    ioWriteTimeMs !== undefined ||
    tempReadBlocks !== undefined ||
    tempWrittenBlocks !== undefined
      ? {
          bufferHits,
          bufferReads,
          bufferDirtied,
          bufferWritten,
          cacheHitRatio: computeCacheHitRatio(bufferHits, bufferReads),
          ioReadTimeMs,
          ioWriteTimeMs,
          tempReadBlocks,
          tempWrittenBlocks,
        }
      : undefined

  const spill = deriveSpill(attrs)

  const workersLaunched = toNumber(attrs["Workers Launched"])
  const workersPlanned = toNumber(attrs["Workers Planned"])
  const perWorker = derivePerWorker(attrs["Workers"])
  const parallel =
    workersLaunched !== undefined || workersPlanned !== undefined || perWorker !== undefined
      ? { workersLaunched, workersPlanned, perWorker }
      : undefined

  const rowsRemovedByFilter = toNumber(attrs["Rows Removed by Filter"])
  const rowsRemovedByJoinFilter = toNumber(attrs["Rows Removed by Join Filter"])
  const heapFetches = toNumber(attrs["Heap Fetches"])
  const startupCost = toNumber(attrs["Startup Cost"])
  const planWidth = toNumber(attrs["Plan Width"])
  const actualStartupTimeMs = toNumber(attrs["Actual Startup Time"])
  const outputColumns = toStringArray(attrs["Output"])

  // Episode 24, Story 24.5 — Sort nodes only; `Sort Space Used`/`Sort Space
  // Type` are populated together with `Sort Method` in real Postgres
  // output, so presence of the method alone is enough to gate the whole
  // sub-object.
  const sort = deriveSort(attrs)

  // Episode 24, Story 24.4 — Hash nodes only.
  const hashBuckets = toNumber(attrs["Hash Buckets"])
  const hashBatches = toNumber(attrs["Hash Batches"])
  const originalHashBatches = toNumber(attrs["Original Hash Batches"])
  // "Peak Memory Usage" is shared with Memoize (below) — only attributed to
  // Hash when this node genuinely IS one (see this function's own doc
  // comment on why `operatorType` is a parameter at all).
  const hashPeakMemoryKb = operatorType === "hash" ? toNumber(attrs["Peak Memory Usage"]) : undefined
  const hash =
    hashBuckets !== undefined || hashBatches !== undefined || originalHashBatches !== undefined || hashPeakMemoryKb !== undefined
      ? { buckets: hashBuckets, batches: hashBatches, originalBatches: originalHashBatches, peakMemoryKb: hashPeakMemoryKb }
      : undefined

  // Episode 24, Story 24.10 — Memoize nodes only.
  const cacheHits = toNumber(attrs["Cache Hits"])
  const cacheMisses = toNumber(attrs["Cache Misses"])
  const cacheEvictions = toNumber(attrs["Cache Evictions"])
  const cacheOverflows = toNumber(attrs["Cache Overflows"])
  const memoizePeakMemoryKb = operatorType === "memoize" ? toNumber(attrs["Peak Memory Usage"]) : undefined
  const memoize =
    cacheHits !== undefined || cacheMisses !== undefined || cacheEvictions !== undefined || cacheOverflows !== undefined || memoizePeakMemoryKb !== undefined
      ? { cacheHits, cacheMisses, cacheEvictions, cacheOverflows, peakMemoryKb: memoizePeakMemoryKb }
      : undefined

  // Episode 24, Story 24.12 — per-node, whichever write operator generated it.
  const walRecords = toNumber(attrs["WAL Records"])
  const walFpi = toNumber(attrs["WAL FPI"])
  const walBytes = toNumber(attrs["WAL Bytes"])
  const wal = walRecords !== undefined || walFpi !== undefined || walBytes !== undefined ? { records: walRecords, fpi: walFpi, bytes: walBytes } : undefined

  // Episode 24, Story 24.11 — Append/MergeAppend runtime partition pruning.
  const subplansRemoved = toNumber(attrs["Subplans Removed"])
  const pruning = subplansRemoved !== undefined ? { subplansRemoved } : undefined

  // Postgres's Actual Total Time is already a per-loop-iteration average as
  // reported by the engine — there is no separate "cumulated" figure to
  // divide out here (see field catalog §7's correction). The two fields
  // are intentionally equal for Postgres.
  const actualTimePerExecutionMs = actualTimeMs

  return {
    rowsRemovedByFilter,
    rowsRemovedByJoinFilter,
    heapFetches,
    actualTimePerExecutionMs,
    actualStartupTimeMs,
    startupCost,
    planWidth,
    outputColumns,
    predicate,
    index,
    join,
    io,
    spill,
    pruning,
    parallel,
    sort,
    hash,
    memoize,
    wal,
  }
}

/** `attrs["Output"]` is `toAttributeValue`'s JSON-stringified form of the
 * raw `Output` array (Postgres's own list of projected expressions) —
 * `undefined` for anything that isn't genuinely a JSON array of strings,
 * never a best-effort partial parse. */
function toStringArray(value: string | number | undefined): string[] | undefined {
  if (typeof value !== "string") return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((v) => typeof v === "string") ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Episode 25 — `attrs["Workers"]` is `toAttributeValue`'s JSON-stringified
 * form of Postgres's own per-worker `Workers` array (real `EXPLAIN`
 * output, `BUFFERS`/plain either way — only `Actual Rows`/`Actual Total
 * Time` are read here, the two the panel's "Worker N" row needs). The TEXT
 * parser (`textParser.ts`'s own `Worker N: actual time=…` line handling)
 * builds the exact same JSON shape so this one parser serves both formats.
 * Malformed/absent input yields `undefined`, never a partial or fabricated
 * worker list. */
function derivePerWorker(value: string | number | undefined): ParallelInfo["perWorker"] {
  if (typeof value !== "string") return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return undefined
    type Worker = NonNullable<ParallelInfo["perWorker"]>[number]
    const workers = parsed
      .map((entry, i): Worker | undefined => {
        if (typeof entry !== "object" || entry === null) return undefined
        const raw = entry as Record<string, unknown>
        const rawWorkerNumber = raw["Worker Number"]
        const workerNumber = typeof rawWorkerNumber === "number" ? rawWorkerNumber : i
        const rows = toNumber(raw["Actual Rows"] as string | number | undefined)
        const timeMs = toNumber(raw["Actual Total Time"] as string | number | undefined)
        if (rows === undefined && timeMs === undefined) return undefined
        return { label: `Worker ${workerNumber}`, rows, timeMs }
      })
      .filter((w): w is Worker => w !== undefined)
    return workers.length > 0 ? workers : undefined
  } catch {
    return undefined
  }
}

/** Episode 36, Story 36.2 — the raw entries of Postgres's per-worker
 * `Workers` array (JSON format, or the same shape the TEXT parser builds). */
function workerEntries(attrs: Attributes): Record<string, unknown>[] {
  const raw = attrs["Workers"]
  if (typeof raw !== "string") return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null) : []
  } catch {
    return []
  }
}

function workerLabel(entry: Record<string, unknown>, i: number): string {
  const n = entry["Worker Number"]
  return `Worker ${typeof n === "number" ? n : i}`
}

function spaceType(raw: unknown): "memory" | "disk" | undefined {
  return raw === "Disk" ? "disk" : raw === "Memory" ? "memory" : undefined
}

/** Sort figures for the leader (node level) and every worker that reported
 * one. In a parallel plan the node-level `Sort Space Used` is the leader's
 * own sort only, so counting it alone understated a parallel spill (3.1 MB
 * of 9.1 MB on the captured plan). */
function sortProcesses(attrs: Attributes): ProcessFigure[] {
  const out: ProcessFigure[] = []
  const leaderKb = toNumber(attrs["Sort Space Used"])
  if (leaderKb !== undefined) out.push({ label: "Leader", kb: leaderKb, type: spaceType(attrs["Sort Space Type"]) })
  workerEntries(attrs).forEach((w, i) => {
    const kb = toNumber(w["Sort Space Used"] as string | number | undefined)
    if (kb !== undefined) out.push({ label: workerLabel(w, i), kb, type: spaceType(w["Sort Space Type"]) })
  })
  return out
}

function deriveSort(attrs: Attributes): SortInfo | undefined {
  const workerMethod = workerEntries(attrs).map((w) => w["Sort Method"]).find((m): m is string => typeof m === "string" && m.length > 0)
  const method = toText(attrs["Sort Method"]) ?? workerMethod
  const processes = sortProcesses(attrs)
  if (method === undefined && processes.length === 0) return undefined
  const diskProcesses = processes.filter((p) => p.type === "disk")
  const anyDisk = diskProcesses.length > 0
  // The total is disk space when any process spilled (an in-memory sort
  // contributes 0 kB of disk), otherwise memory.
  const counted = anyDisk ? diskProcesses : processes
  // A process that went to disk names an external method; prefer it over
  // the leader's in-memory method when they differ.
  const diskMethod = anyDisk
    ? [toText(attrs["Sort Space Type"]) === "Disk" ? toText(attrs["Sort Method"]) : undefined, ...workerEntries(attrs).filter((w) => w["Sort Space Type"] === "Disk").map((w) => w["Sort Method"])].find(
        (m): m is string => typeof m === "string" && m.length > 0,
      )
    : undefined
  return {
    method: diskMethod ?? method,
    spaceUsedKb: counted.length > 0 ? counted.reduce((sum, p) => sum + p.kb, 0) : undefined,
    spaceType: anyDisk ? "disk" : processes.find((p) => p.type !== undefined)?.type,
    perProcess: processes.length > 1 ? processes : undefined,
    // Every process that printed a sort figure has REPORTED, including one
    // that sorted in memory: it reported 0 kB of disk, it is not missing.
    processesReported: processes.length > 1 ? processes.length : undefined,
    processesWithDisk: anyDisk && processes.length > 1 ? diskProcesses.length : undefined,
  }
}

/** Hash aggregate (PostgreSQL 13+) `Disk Usage`, leader plus workers. A
 * process that reports batches but no `Disk Usage` (TEXT format omits it
 * when there is one batch) reported 0 kB of disk; it is not missing. */
function hashAggDiskProcesses(attrs: Attributes): ProcessFigure[] {
  const out: ProcessFigure[] = []
  const figure = (disk: unknown, batches: unknown): number | undefined => {
    const kb = toNumber(disk as string | number | undefined)
    if (kb !== undefined) return kb
    return toNumber(batches as string | number | undefined) !== undefined ? 0 : undefined
  }
  const leaderKb = figure(attrs["Disk Usage"], attrs["HashAgg Batches"])
  if (leaderKb !== undefined) out.push({ label: "Leader", kb: leaderKb, type: "disk" })
  workerEntries(attrs).forEach((w, i) => {
    const kb = figure(w["Disk Usage"], w["HashAgg Batches"])
    if (kb !== undefined) out.push({ label: workerLabel(w, i), kb, type: "disk" })
  })
  return out
}

/** Disk SPACE: the sum of each process's own peak temporary-file space.
 * This is not temporary-file I/O (`io.tempWrittenBlocks`), which counts
 * every block written, including rewrites across merge passes or batches,
 * and can be larger. */
function deriveSpill(attrs: Attributes): PlanNode["spill"] {
  const sort = deriveSort(attrs)
  if (sort?.spaceType === "disk") {
    return {
      occurred: true,
      bytesLocal: sort.spaceUsedKb !== undefined ? sort.spaceUsedKb * 1024 : undefined,
      detail: "external sort",
      processesReported: sort.processesReported,
      processesWithDisk: sort.processesWithDisk,
    }
  }
  const hashAgg = hashAggDiskProcesses(attrs)
  const spilled = hashAgg.filter((p) => p.kb > 0)
  if (spilled.length > 0) {
    const kb = spilled.reduce((sum, p) => sum + p.kb, 0)
    return {
      occurred: true,
      bytesLocal: kb * 1024,
      detail: "hash spill",
      processesReported: hashAgg.length > 1 ? hashAgg.length : undefined,
      processesWithDisk: hashAgg.length > 1 ? spilled.length : undefined,
    }
  }
  return undefined
}

function sumDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined && b === undefined) return undefined
  return (a ?? 0) + (b ?? 0)
}
