// Episode 36, Story 36.7 — referrals to WalStack are measured from UTM tags
// on PlanReader's own outbound links, counted on walstack.io. PlanReader
// itself sends nothing (no analytics, no beacons: see networkGuard tests),
// so these tags are the whole measurement. This checks every outbound
// walstack.io link in the source and the static HTML is attributable and
// carries only fixed, closed-set values — never anything from a plan.
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { WALSTACK_SNAPSHOT_REVIEW_URLS } from "../../graph/detailPanel/funnelCallouts"

const ROOT = path.resolve(__dirname, "../../..")
const STATIC_PAGES = ["index.html", "postgresql-execution-plan-analyzer.html", "sql-server-execution-plan-analyzer.html", "snowflake-query-profile-analyzer.html"]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === "__tests__" || name === "fixtures" ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

const KNOWN_CAMPAIGNS = new Set([
  "postgres_plan_handoff",
  "sqlserver_plan_handoff",
  "snowflake_plan_handoff",
  "postgres_snapshot_review",
  "creator_credit",
  "header_professional_help",
  "brand_byline",
])

/** Every literal outbound walstack.io link (href attribute or string). */
function outboundLinks(): Array<{ file: string; url: string }> {
  const found: Array<{ file: string; url: string }> = []
  for (const page of STATIC_PAGES) {
    const html = readFileSync(path.join(ROOT, page), "utf8")
    for (const m of html.matchAll(/href="(https:\/\/walstack\.io[^"]*)"/g)) found.push({ file: page, url: m[1].replace(/&amp;/g, "&") })
  }
  for (const file of sourceFiles(path.join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8")
    for (const m of text.matchAll(/"(https:\/\/walstack\.io[^"$`]*\?[^"$`]*)"/g)) {
      // A prefix that a template completes (it ends in "=") is checked via
      // its completed values below, not as a link of its own.
      if (!m[1].endsWith("=")) found.push({ file, url: m[1] })
    }
  }
  for (const url of Object.values(WALSTACK_SNAPSHOT_REVIEW_URLS)) found.push({ file: "funnelCallouts.ts", url })
  return found
}

describe("WalStack referral attribution", () => {
  const links = outboundLinks()

  it("finds the links it is meant to check", () => {
    expect(links.length).toBeGreaterThanOrEqual(15)
  })

  it.each(links.map((l) => [l.file.replace(ROOT, ""), l.url]))("%s → %s is tagged with known, fixed values", (_, raw) => {
    const url = new URL(raw)
    expect(url.searchParams.get("utm_source")).toBe("planreader")
    expect(url.searchParams.get("utm_medium")).toBe("tool")
    expect(KNOWN_CAMPAIGNS.has(url.searchParams.get("utm_campaign") ?? "")).toBe(true)
    const content = url.searchParams.get("utm_content")
    if (content !== null) expect(content).toMatch(/^[a-z_-]+$/)
    expect(url.hash).toBe("")
  })

  it("app and landing-page bylines can be told apart", () => {
    const bylines = links.filter((l) => l.url.includes("utm_campaign=brand_byline")).map((l) => new URL(l.url).searchParams.get("utm_content"))
    expect(new Set(bylines)).toEqual(new Set(["app_header", "landing_footer", "homepage_snapshot"]))
  })
})
