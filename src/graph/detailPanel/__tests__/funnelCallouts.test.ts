import { describe, expect, it } from "vitest"
import { getFunnelCallout, getSummaryHandoffText, WALSTACK_CREATOR_URL, WALSTACK_HEADER_HELP_URL, WALSTACK_LABS_URL, WALSTACK_POSTGRES_URL, WALSTACK_SAMPLE_REPORT_URL, WALSTACK_SQLSERVER_PATH, WALSTACK_SQLSERVER_URL, WALSTACK_SNOWFLAKE_URL } from "../funnelCallouts"

describe("getFunnelCallout", () => {
  it("maps Postgres to the production investigation with the exact fixed campaign URL", () => {
    const callout = getFunnelCallout("postgres")
    expect(callout.product).toBe("walstack-postgres")
    expect(callout.url).toBe("https://walstack.io/postgresql-performance-investigation?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff")
    expect(callout.url).toBe(WALSTACK_POSTGRES_URL)
    expect(callout.text).toMatch(/production workload investigation/)
    expect(callout.cta).toBe("Explore professional PostgreSQL help")
  })

  it("maps SQL Server and Snowflake to their own capability pages", () => {
    expect(getFunnelCallout("sqlserver").url).toBe(WALSTACK_SQLSERVER_URL)
    expect(getFunnelCallout("snowflake").url).toBe(WALSTACK_SNOWFLAKE_URL)
    expect(getFunnelCallout("sqlserver").url).toContain(`${WALSTACK_SQLSERVER_PATH}?`)
    expect(getFunnelCallout("snowflake").url).toContain("/snowflake-performance?")
  })

  it("keeps every destination fixed and free of plan-derived values", () => {
    for (const destination of [WALSTACK_LABS_URL, WALSTACK_POSTGRES_URL, WALSTACK_SQLSERVER_URL, WALSTACK_SNOWFLAKE_URL, WALSTACK_SAMPLE_REPORT_URL, WALSTACK_CREATOR_URL, WALSTACK_HEADER_HELP_URL]) {
      const url = new URL(destination)
      expect(url.origin).toBe("https://walstack.io")
      // Story 36.7 allows an optional utm_content naming the surface.
      expect([...url.searchParams.keys()].slice(0, 3)).toEqual(["utm_source", "utm_medium", "utm_campaign"])
      expect([...url.searchParams.keys()].slice(3).every((k) => k === "utm_content")).toBe(true)
      expect(url.hash).toBe("")
    }
  })

  it("explains the clean-plan boundary without implying a diagnosis", () => {
    expect(getSummaryHandoffText("postgres", false)).toMatch(/clean plan does not rule out a production problem/)
    expect(getSummaryHandoffText("postgres", true)).toMatch(/rank safe changes/)
  })
})

// Episode 36, Story 36.6/36.7 — snapshot-review hand-off.
import { getFunnelCallout as getCallout, snapshotReviewTopic, WALSTACK_SNAPSHOT_REVIEW_URLS } from "../funnelCallouts"

describe("snapshot review hand-off", () => {
  it("every snapshot-review URL is a fixed walstack.io URL with a closed set of UTM values", () => {
    for (const [topic, url] of Object.entries(WALSTACK_SNAPSHOT_REVIEW_URLS)) {
      const parsed = new URL(url)
      expect(parsed.origin + parsed.pathname).toBe("https://walstack.io/snapshot")
      expect(Object.fromEntries(parsed.searchParams)).toEqual({
        utm_source: "planreader",
        utm_medium: "tool",
        utm_campaign: "postgres_snapshot_review",
        utm_content: topic,
      })
    }
  })

  it("picks the most consequential topic when several findings apply", () => {
    expect(snapshotReviewTopic("postgres", ["seq-scan-on-large-table", "bad-row-estimate"])).toBe("estimates")
    expect(snapshotReviewTopic("postgres", ["temp-io", "high-loop-count"])).toBe("memory")
    expect(snapshotReviewTopic("postgres", ["non-sargable-predicate"])).toBeUndefined()
  })

  it("treats numbered rule ids (missing-index-opportunity-0 style) by family", () => {
    expect(snapshotReviewTopic("postgres", ["disk-spill-1"])).toBe("memory")
  })

  it("keeps the generic hand-off for other engines and for no findings", () => {
    expect(getCallout("sqlserver", ["bad-row-estimate"]).url).not.toContain("snapshot_review")
    expect(getCallout("postgres", []).cta).toBe("Explore professional PostgreSQL help")
  })

  it("keeps the same dismissal key as the generic PostgreSQL hand-off", () => {
    expect(getCallout("postgres", ["bad-row-estimate"]).product).toBe(getCallout("postgres").product)
  })
})
