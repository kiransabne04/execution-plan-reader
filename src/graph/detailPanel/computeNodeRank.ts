import { selfTimeMs } from "../../parsers/executionTotals"
import type { PlanNode } from "../../parsers/normalize"
import type { PlanContext } from "../../rules/types"

function hasValue(entry: { id: string; value: number | undefined }): entry is { id: string; value: number } {
  return entry.value !== undefined && Number.isFinite(entry.value)
}

/** `undefined` when this node (or fewer than 2 comparable nodes overall)
 * has no comparable figure to rank — an honest "not available", never a
 * rank computed against a metric the node doesn't actually report. */
export function computeNodeRank(node: PlanNode, context: PlanContext): { rank: number; total: number; metric: "time" | "cost" } | undefined {
  const timed = context.allNodes.map((n) => ({ id: n.id, value: selfTimeMs(n) })).filter(hasValue)
  const metric = timed.length > 0 ? "time" : "cost"
  const ranked = metric === "time"
    ? timed
    : context.allNodes.map((n) => ({ id: n.id, value: n.estimatedCost })).filter(hasValue)

  if (ranked.length < 2) return undefined
  ranked.sort((a, b) => b.value - a.value)
  const index = ranked.findIndex((n) => n.id === node.id)
  if (index === -1) return undefined
  return { rank: index + 1, total: ranked.length, metric }
}

const ORDINAL_SUFFIX: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" }

/** "1st"/"2nd"/"3rd"/"4th"... — English ordinal suffix, the exact wording
 * the mock's own "3rd slowest of 7" chip uses. */
export function formatOrdinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${ORDINAL_SUFFIX[n % 10] ?? "th"}`
}
