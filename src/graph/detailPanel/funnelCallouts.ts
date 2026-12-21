import type { Engine } from "../../parsers/normalize"
import { ruleFamily } from "../../rules/summarize"

export interface FunnelCallout {
  product: "walstack-postgres" | "walstack-sqlserver" | "walstack-snowflake"
  text: string
  cta: string
  url: string
}

// Fixed destinations only. Never derive a URL from plan data, findings,
// location.href, or the share-link fragment (which contains the raw plan).
export const WALSTACK_POSTGRES_URL =
  "https://walstack.io/postgresql-performance-investigation?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff"
// Owner decision: where the SQL Server hand-off lands. "/sql-server-performance"
// is live but noindex on walstack.io since 24 Nov 2026; "/query-rescue" reviews
// one slow PostgreSQL or SQL Server statement and is indexed. Change only this
// line to switch. Snowflake stays on its own page.
export const WALSTACK_SQLSERVER_PATH: "/sql-server-performance" | "/query-rescue" = "/query-rescue"
export const WALSTACK_SQLSERVER_URL =
  `https://walstack.io${WALSTACK_SQLSERVER_PATH}?utm_source=planreader&utm_medium=tool&utm_campaign=sqlserver_plan_handoff`
export const WALSTACK_SNOWFLAKE_URL =
  "https://walstack.io/snowflake-performance?utm_source=planreader&utm_medium=tool&utm_campaign=snowflake_plan_handoff"
export const WALSTACK_SAMPLE_REPORT_URL =
  "https://walstack.io/sample-report?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff"
export const WALSTACK_CREATOR_URL =
  "https://walstack.io/about?utm_source=planreader&utm_medium=tool&utm_campaign=creator_credit"
// Episode 36, Story 36.3 — the brand identity shown on every PlanReader
// surface ("Built by WalStack Labs"), so the free tool is visibly ours.
export const WALSTACK_LABS_NAME = "WalStack Labs"
export const WALSTACK_LABS_BYLINE = `Built by ${WALSTACK_LABS_NAME}`
export const WALSTACK_LABS_URL =
  "https://walstack.io/?utm_source=planreader&utm_medium=tool&utm_campaign=brand_byline&utm_content=app_header"
// Story 36.7 — the same byline on the three product landing pages, tagged
// separately so referrals from the app and from the landing pages can be
// told apart on walstack.io.
export const WALSTACK_LABS_LANDING_URL =
  "https://walstack.io/?utm_source=planreader&utm_medium=tool&utm_campaign=brand_byline&utm_content=landing_footer"
// Story 36.7 — the PostgreSQL landing page's two hand-off links, tagged
// apart from the in-app hand-off that shares their campaign.
export const WALSTACK_POSTGRES_LANDING_URL =
  "https://walstack.io/postgresql-performance-investigation?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff&utm_content=postgres_landing"
export const WALSTACK_SAMPLE_REPORT_LANDING_URL =
  "https://walstack.io/sample-report?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff&utm_content=postgres_landing"
export const WALSTACK_HEADER_HELP_URL =
  "https://walstack.io/?utm_source=planreader&utm_medium=tool&utm_campaign=header_professional_help"

const CALLOUTS: Record<Engine, FunnelCallout> = {
  postgres: {
    product: "walstack-postgres",
    text: "A plan shows one execution. Persistent latency, CPU, locks, or connection pressure may need a production workload investigation.",
    cta: "Explore professional PostgreSQL help",
    url: WALSTACK_POSTGRES_URL,
  },
  sqlserver: {
    product: "walstack-sqlserver",
    text: "If this SQL Server issue persists across the workload, WalStack can review the wider performance context.",
    cta: "See SQL Server performance help",
    url: WALSTACK_SQLSERVER_URL,
  },
  snowflake: {
    product: "walstack-snowflake",
    text: "If query performance varies beyond this Snowflake plan, WalStack can review the wider workload.",
    cta: "See Snowflake performance help",
    url: WALSTACK_SNOWFLAKE_URL,
  },
}

// Episode 36, Story 36.6 — PostgreSQL findings that a single plan can only
// hint at, and that WalStack's free PostgreSQL snapshot review looks at
// across the whole workload. Each topic has ONE fixed URL below: the
// finding picks which constant is used, but no rule id, node, or other
// plan-derived text is ever written into a URL (the rule at the top of
// this file still holds). `utm_content` names the topic so referrals can
// be counted by topic on WalStack's side (Story 36.7).
export type SnapshotReviewTopic = "estimates" | "memory" | "io" | "repeated-work"

const SNAPSHOT_REVIEW_BASE =
  "https://walstack.io/snapshot?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_snapshot_review&utm_content="

export const WALSTACK_SNAPSHOT_REVIEW_URLS: Record<SnapshotReviewTopic, string> = {
  estimates: `${SNAPSHOT_REVIEW_BASE}estimates`,
  memory: `${SNAPSHOT_REVIEW_BASE}memory`,
  io: `${SNAPSHOT_REVIEW_BASE}io`,
  "repeated-work": `${SNAPSHOT_REVIEW_BASE}repeated-work`,
}

/** Rule family -> topic. Only rules whose likely cause sits outside the
 * one plan (statistics, settings, cache, workload shape) are listed;
 * plan-local findings such as a non-sargable predicate are not. */
const SNAPSHOT_TOPIC_BY_RULE: Record<string, SnapshotReviewTopic> = {
  "bad-row-estimate": "estimates",
  "disk-spill": "memory",
  "sort-disk": "memory",
  "hash-batching": "memory",
  "temp-io": "memory",
  "buffer-cache-inefficiency": "io",
  "seq-scan-on-large-table": "io",
  "index-only-heap-fetches": "io",
  "high-loop-count": "repeated-work",
  "nested-loop-explosion": "repeated-work",
  "materialize-repeated": "repeated-work",
}

/** Most consequential first, when a node or plan has several. */
const SNAPSHOT_TOPIC_PRIORITY: SnapshotReviewTopic[] = ["estimates", "memory", "repeated-work", "io"]

const SNAPSHOT_REVIEW_TEXT: Record<SnapshotReviewTopic, string> = {
  estimates:
    "Estimates this far off usually come from statistics or data skew, which one plan can't show. A free PostgreSQL snapshot review checks statistics and settings across your busiest queries.",
  memory:
    "Spills like this depend on memory settings and how many queries run at once. A free PostgreSQL snapshot review checks work_mem and memory pressure across the workload.",
  io:
    "Reading from disk here may be one query or the whole cache. A free PostgreSQL snapshot review checks cache hit rates and missing indexes across your busiest queries.",
  "repeated-work":
    "Repeated inner work often traces back to estimates and indexing across many queries. A free PostgreSQL snapshot review looks at the workload, not just this run.",
}

export const SNAPSHOT_REVIEW_CTA = "Get a free PostgreSQL snapshot review"

/** The snapshot-review topic for a set of PostgreSQL findings, or
 * `undefined` when none of them is one the review covers. */
export function snapshotReviewTopic(engine: Engine, ruleIds: readonly string[]): SnapshotReviewTopic | undefined {
  if (engine !== "postgres") return undefined
  const topics = new Set(ruleIds.map((id) => SNAPSHOT_TOPIC_BY_RULE[ruleFamily(id)]).filter(Boolean))
  return SNAPSHOT_TOPIC_PRIORITY.find((t) => topics.has(t))
}

/** The hand-off for an engine. For PostgreSQL findings the snapshot review
 * covers, a finding-specific snapshot-review callout replaces the generic
 * one; it keeps the same `product` so one dismissal hides both. */
export function getFunnelCallout(engine: Engine, ruleIds: readonly string[] = []): FunnelCallout {
  const topic = snapshotReviewTopic(engine, ruleIds)
  if (!topic) return CALLOUTS[engine]
  return {
    product: "walstack-postgres",
    text: SNAPSHOT_REVIEW_TEXT[topic],
    cta: SNAPSHOT_REVIEW_CTA,
    url: WALSTACK_SNAPSHOT_REVIEW_URLS[topic],
  }
}

export function getSummaryHandoffText(engine: Engine, hasFindings: boolean): string {
  if (engine === "postgres") {
    return hasFindings
      ? "A plan shows one execution. If latency, CPU, locks, or connection pressure persist, WalStack can investigate the workload and rank safe changes."
      : "No rule fired in this plan, but a clean plan does not rule out a production problem. If latency, CPU, locks, or connection pressure persist, WalStack can investigate the workload and rank safe changes."
  }
  return hasFindings
    ? CALLOUTS[engine].text
    : `No rule fired in this plan, but a clean plan does not rule out a production problem. ${CALLOUTS[engine].text}`
}
