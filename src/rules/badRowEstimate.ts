// MVP rule 2: estimate-vs-actual row mismatch beyond a threshold ratio.
// Required suppression: BitmapAnd/BitmapOr always report actual rows = 0 on
// Postgres — a genuine engine quirk, not a real mismatch. See
// .claude/skills/rule-engine-authoring/SKILL.md and
// .claude/skills/postgres-plan-parsing/SKILL.md.
//
// Episode 25, Story 25.4 — severity used to be a flat "warning" the moment
// the ratio cleared MISMATCH_RATIO_THRESHOLD. A 50x ratio on 1 → 50 rows
// and a 50,000x ratio on 10 → 500,000 rows are not equally material, even
// though both clear the same ratio gate — severity is now graded using
// ratio, absolute row difference, this node's own share of total plan
// runtime, and whether the node feeds a join (see
// `severityForEstimateError` below). The firing GATE itself
// (`computeMismatchFactor`'s own `isBad`) is UNCHANGED — still ratio-only —
// so the mismatch badge (`buildGraphElements.ts`) and this rule keep
// agreeing on WHETHER a mismatch is worth surfacing at all; only the
// severity assigned to an already-firing mismatch is new.
//
// Story 25.5 — the old longText named "stale table statistics" as "the
// most common cause," stated as settled fact this app can't actually
// verify from one pasted plan. Replaced with an investigate-list phrased
// as "large estimate errors may warrant checking..." (statistics
// freshness, correlated columns, extended statistics, skewed data,
// predicates, parameter values) — never a single claimed root cause.

import { comparableRowCounts } from "../parsers/executionTotals"
import type { PlanNode, Warning } from "../parsers/normalize"
import { JOIN_OPERATOR_TYPES } from "./explodingJoin"
import { formatNumber } from "./format"
import type { PlanContext, Rule } from "./types"

export const MISMATCH_RATIO_THRESHOLD = 10

/** Below this many rows of absolute difference, even a huge RATIO isn't
 * material — 1 → 50 rows is technically a 50x mismatch but is only 49 rows
 * of real-world consequence, the story's own "might be harmless" example.
 * Below this floor, severity is capped at `info` regardless of ratio. */
export const ABS_ROW_DIFFERENCE_MATERIALITY_FLOOR = 500

/** A ratio at or above this is "very large" on its own — one of three
 * independent escalation signals toward `critical` (see
 * `severityForEstimateError`). `factor === undefined` (the near-infinite
 * actualRows === 0 case) always counts as very large too. */
export const LARGE_RATIO_THRESHOLD = 1_000

/** This node's own share of the plan's total actual runtime, at or above
 * which the estimate error is judged to have a meaningful runtime
 * contribution — a second independent escalation signal. */
export const RUNTIME_SHARE_THRESHOLD = 0.1

const SUPPRESSED_OPERATOR_TYPES = new Set(["bitmap_and", "bitmap_or"])

export interface MismatchFactorResult {
  isBad: boolean
  /** Rounded whole number, or `undefined` for the near-infinite-ratio case
   * (actualRows === 0 with a positive estimate) — there's no clean number
   * to show for that, only "far" (this rule's own prose fallback). */
  factor: number | undefined
  direction: "more" | "fewer"
}

/**
 * Pure: the row-count mismatch ratio between estimated and actual rows.
 * Shared by this rule's own prose (`shortText`/`longText` below) AND
 * `buildGraphElements.ts`'s node-card mismatch badge (spec §3: "Badges |
 * ... mismatch factor" — the design mockup renders this as "est. mismatch
 * 95×") — one source of truth for the number, not two independently
 * computed ratios that could silently drift apart from each other.
 */
export function computeMismatchFactor(
  estimatedRows: number | undefined,
  actualRows: number | undefined,
): MismatchFactorResult | undefined {
  if (
    estimatedRows === undefined ||
    actualRows === undefined ||
    !Number.isFinite(estimatedRows) ||
    !Number.isFinite(actualRows) ||
    estimatedRows <= 0 ||
    actualRows < 0
  ) {
    return undefined // insufficient/degenerate data — treat as "can't tell", never guess
  }

  const ratio = actualRows === 0 ? Infinity : actualRows / estimatedRows
  const isBad = ratio >= MISMATCH_RATIO_THRESHOLD || ratio <= 1 / MISMATCH_RATIO_THRESHOLD
  const direction = ratio > 1 ? "more" : "fewer"
  const rawFactor = ratio > 1 ? ratio : 1 / ratio
  const factor = Number.isFinite(rawFactor) ? Math.round(rawFactor) : undefined
  return { isBad, factor, direction }
}

/**
 * Story 36.2: the mismatch factor for a node, with estimate and actual put
 * on the same basis first (`comparableRowCounts`). SQL Server's estimate is
 * per execution while its actual covers every execution, so comparing the
 * raw fields flagged every accurately-estimated inner side of a nested
 * loop (a Key Lookup estimated at 0.6 rows per execution that returned
 * 6,667 rows over 10,000 executions read as "11,000x off"). Every caller
 * that shows a mismatch for a node goes through this, never the raw fields.
 */
export function computeNodeMismatchFactor(node: PlanNode): MismatchFactorResult | undefined {
  const counts = comparableRowCounts(node)
  return counts ? computeMismatchFactor(counts.estimated, counts.actual) : undefined
}

/**
 * Story 25.4's materiality grading, kept as its own pure function so it's
 * directly unit-testable against the story's two worked examples without
 * going through the full rule. Three independent escalation signals toward
 * `critical` — a very large ratio, a meaningful share of total runtime, and
 * feeding a join (join algorithm selection leans heavily on row estimates,
 * so a bad estimate ON a join node itself is more consequential than one on
 * a leaf scan) — deliberately checked as "how many of these three hold",
 * not any single one alone, so no one factor can unilaterally force
 * `critical`. The absolute-row-difference floor is a hard cap checked
 * FIRST: below it, the finding still surfaces (it's real, and still shown),
 * but never above `info` — a 50x ratio on 49 rows is not worth a warning
 * regardless of how the other three signals look.
 *
 * NOTE on "join impact": this only checks whether THIS node itself is a
 * join operator — not whether a DESCENDANT join further up the tree
 * consumes this node's output (that fuller, ancestry-aware relationship is
 * `cardinalityPropagation.ts`'s own job, Story 25.1/25.7, which this rule
 * deliberately doesn't reach for — a single-node `Rule` function has no
 * business walking the tree itself).
 */
export function severityForEstimateError(
  node: Pick<PlanNode, "operatorType" | "actualTimeMs" | "actualInclusiveTimeMs">,
  estimatedRows: number,
  actualRows: number,
  factor: number | undefined,
  context: Pick<PlanContext, "hasActualData" | "totalActualTimeMs">,
): Warning["severity"] {
  const absDifference = Math.abs(actualRows - estimatedRows)
  if (absDifference < ABS_ROW_DIFFERENCE_MATERIALITY_FLOOR) return "info"

  const veryLargeRatio = factor === undefined || factor >= LARGE_RATIO_THRESHOLD
  const nodeTimeMs = node.actualInclusiveTimeMs ?? node.actualTimeMs
  const meaningfulRuntimeShare =
    context.hasActualData &&
    context.totalActualTimeMs !== undefined &&
    context.totalActualTimeMs > 0 &&
    nodeTimeMs !== undefined &&
    nodeTimeMs / context.totalActualTimeMs >= RUNTIME_SHARE_THRESHOLD
  const feedsJoin = JOIN_OPERATOR_TYPES.has(node.operatorType)

  const escalationSignals = [veryLargeRatio, meaningfulRuntimeShare, feedsJoin].filter(Boolean).length
  return escalationSignals >= 2 ? "critical" : "warning"
}

const parentMaps = new WeakMap<PlanNode[], Map<string, PlanNode>>()

/** Operators that pull rows from a child only as their own output is
 * demanded, so a Limit above them stops the child early too. Anything not
 * listed (Sort, Hash, a hashed or plain aggregate, unknown operators) reads
 * its input to completion before or regardless of what is asked of it. */
const STREAMING_PARENT_TYPES = new Set([
  "gather",
  "gather_merge",
  "append",
  "merge_append",
  "result",
  "subquery_scan",
  "project_set",
  "materialize",
  "memoize",
  "unique",
  "group",
  "group_aggregate",
  "window_agg",
  "lock_rows",
  "merge_join",
])

/** Whether `parent` stops reading `child` early when its own output is cut
 * short. Joins are per side: a hash join streams its outer (probe) input
 * but builds its whole inner (Hash) input first; a nested loop streams its
 * outer input but runs its inner input to completion for each outer row,
 * unless it is a semi/anti join or the inner side is unique (it stops at
 * the first match). */
function pullsChildOnDemand(parent: PlanNode, child: PlanNode): boolean {
  if (child.role !== "main") return false
  const mainChildren = parent.children.filter((c) => c.role === "main")
  const isOuter = mainChildren[0]?.id === child.id
  switch (parent.operatorType) {
    case "hash_join":
      return isOuter
    case "nested_loop_join": {
      if (isOuter) return true
      const joinType = parent.attributes["Join Type"]
      return joinType === "Semi" || joinType === "Anti" || String(parent.attributes["Inner Unique"]) === "true"
    }
    case "aggregate":
      // JSON reports every aggregate as "Aggregate" plus a Strategy; only a
      // sorted (group) aggregate streams.
      return parent.attributes["Strategy"] === "Sorted"
    default:
      return STREAMING_PARENT_TYPES.has(parent.operatorType)
  }
}

/** Story 36.2: whether this node's output was cut short by a Postgres
 * Limit. Postgres's row estimate for a node is what it would produce if
 * run to completion; a Limit stops pulling rows early, so "far fewer rows
 * than estimated" there is the Limit working, not an estimate error (a real
 * captured top-N query reported a Sort as "9,682x off" for exactly this).
 * That holds only when every operator between the node and the Limit pulls
 * rows on demand: a hash-join build input, a sort's input or a hashed
 * aggregate's input is read in full whatever the Limit asks for, so a low
 * count there is a genuine estimate error and stays reported. SQL Server
 * needs no equivalent: its EstimateRows already applies the row goal. */
export function isDemandLimitedByPostgresLimit(node: PlanNode, context: PlanContext): boolean {
  if (node.engine !== "postgres") return false
  let parents = parentMaps.get(context.allNodes)
  if (!parents) {
    parents = new Map()
    for (const n of context.allNodes) for (const c of n.children) parents.set(c.id, n)
    parentMaps.set(context.allNodes, parents)
  }
  let child = node
  for (let parent = parents.get(node.id); parent; child = parent, parent = parents.get(parent.id)) {
    if (parent.operatorType === "limit") return child.role === "main"
    if (!pullsChildOnDemand(parent, child)) return false
  }
  return false
}

export const badRowEstimate: Rule = (node, context) => {
  if (SUPPRESSED_OPERATOR_TYPES.has(node.operatorType)) return []

  // Story 36.2: estimate and actual on the same basis (see
  // `computeNodeMismatchFactor`). Severity's absolute-difference floor uses
  // the same like-for-like pair, never the raw fields.
  const counts = comparableRowCounts(node)
  if (!counts) return []
  const { estimated: estimatedRows, actual: actualRows } = counts

  const result = computeMismatchFactor(estimatedRows, actualRows)
  if (!result || !result.isBad) return []
  if (result.direction === "fewer" && isDemandLimitedByPostgresLimit(node, context)) return []

  const { direction, factor } = result
  const factorText = factor !== undefined ? `${formatNumber(factor)}x` : "far"
  const severity = severityForEstimateError(node, estimatedRows, actualRows, factor, context)

  const ratioForDisplay = actualRows === 0 ? Infinity : actualRows / estimatedRows
  const estimateText = formatNumber(Math.round(estimatedRows))
  const basisNote =
    counts.basis === "all-executions" && counts.estimatedExecutions !== undefined
      ? ` Both figures cover all executions: SQL Server estimated ${formatNumber(node.estimatedRows ?? 0)} rows per execution ` +
        `over about ${formatNumber(Math.round(counts.estimatedExecutions))} executions.`
      : counts.basis === "per-loop" && node.loops !== undefined && node.loops > 1
        ? ` Both figures are per loop; this operator ran ${formatNumber(node.loops)} times.`
        : ""

  return [
    {
      ruleId: "bad-row-estimate",
      severity,
      shortText: `Estimate off by ${factorText}: expected ${estimateText} rows, got ${formatNumber(actualRows)}.`,
      longText:
        `The planner estimated ${estimateText} rows for this ${node.rawOperatorLabel} but ` +
        `${formatNumber(actualRows)} actually came out — ${factorText} ${direction} than expected.${basisNote} Bad estimates ` +
        `like this often cascade into a worse plan shape further up the tree (e.g. the wrong join algorithm gets ` +
        `picked). This single plan can't confirm a single root cause — large estimate errors may warrant checking ` +
        `statistics freshness, correlated columns, extended statistics, skewed data, predicates, and parameter ` +
        `values used for this run.`,
      provenance: {
        threshold: `ratio ≥ ${MISMATCH_RATIO_THRESHOLD} or ≤ ${(1 / MISMATCH_RATIO_THRESHOLD).toFixed(2)}`,
        computed: Number.isFinite(ratioForDisplay) ? ratioForDisplay.toFixed(3) : "∞ (0 actual rows)",
        additionalConditions: [`abs(actual − estimated) ≥ ${formatNumber(ABS_ROW_DIFFERENCE_MATERIALITY_FLOOR)} rows for above-info severity`],
      },
    },
  ]
}
