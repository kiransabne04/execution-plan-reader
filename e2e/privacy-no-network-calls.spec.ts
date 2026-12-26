// The real-browser version of Episode 7's testing requirement that jsdom
// couldn't provide: "intercept all network calls during a full rule-based-
// path user flow (paste -> parse -> visualize -> view warnings) and assert
// none contain plan text, table/column names, or literal values." See
// .claude/skills/privacy-architecture/SKILL.md.
//
// The request listener is attached only AFTER the initial page load
// finishes, so the page's own document/JS/CSS asset fetches (expected,
// same-origin, harmless) aren't counted — the assertion is that the
// ANALYZE interaction itself causes zero network requests, not that the
// page loaded with zero.

import { test, expect } from "@playwright/test"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { loadFixture } from "./testUtils.js"

const ANALYZE_BUTTON = /analyze plan/i
const FIXTURES_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/fixtures")

test("zero outbound requests while analyzing a Postgres plan", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("paste-textarea")).toBeVisible()

  const requestsDuringAnalysis: string[] = []
  page.on("request", (req) => requestsDuringAnalysis.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("postgres", "multi-way-join.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()
  await expect(page.getByTestId("findings-handoff").getByRole("link")).toHaveAttribute(
    "href",
    "https://walstack.io/postgresql-performance-investigation?utm_source=planreader&utm_medium=tool&utm_campaign=postgres_plan_handoff",
  )
  await page.waitForTimeout(500) // settle window for anything async

  expect(requestsDuringAnalysis).toEqual([])
})

test("zero outbound requests while analyzing a SQL Server plan and switching statements", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("paste-textarea")).toBeVisible()

  const requestsDuringAnalysis: string[] = []
  page.on("request", (req) => requestsDuringAnalysis.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("sqlserver", "multi-statement-batch.xml"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()
  await page.getByTestId("statement-picker-trigger").click()
  await page.getByRole("listbox", { name: "Statements in this batch" }).getByRole("option").nth(1).click()
  await page.waitForTimeout(500)

  expect(requestsDuringAnalysis).toEqual([])
})

test("zero outbound requests while analyzing a Snowflake plan", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("paste-textarea")).toBeVisible()

  const requestsDuringAnalysis: string[] = []
  page.on("request", (req) => requestsDuringAnalysis.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("snowflake", "join-filter-aggregate.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()
  await page.waitForTimeout(500)

  expect(requestsDuringAnalysis).toEqual([])
})

test("zero outbound requests even on a parse failure (no accidental error-telemetry call)", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("paste-textarea")).toBeVisible()

  const requestsDuringAnalysis: string[] = []
  page.on("request", (req) => requestsDuringAnalysis.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("postgres", "non-plan-text.txt"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("parse-error")).toBeVisible()
  await page.waitForTimeout(500)

  expect(requestsDuringAnalysis).toEqual([])
})

// Story 11.2: loading a client-side-only shareable link must never send its
// fragment content in any network request — this is structurally guaranteed
// by the URL fragment itself (browsers never include it in a request line),
// but this test makes that guarantee explicit and regression-checkable
// rather than merely assumed. Uses the real UI end-to-end (paste -> copy
// link -> read from clipboard -> open in a fresh page) rather than
// hand-building a fragment, so it also exercises the actual "copy shareable
// link" button, not just the underlying encode function.
test("Story 11.2: a real copied share link decodes/renders locally with the fragment never appearing in any request", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])

  await page.goto("/")
  await page.getByTestId("paste-textarea").fill(loadFixture("sqlserver", "seek-and-key-lookup.xml"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()

  await page.getByRole("button", { name: /copy shareable link/i }).click()
  await page.getByTestId("share-link-confirm-copy").click()
  const copiedUrl = await page.evaluate(() => navigator.clipboard.readText())
  expect(copiedUrl).toContain("#plan=")
  const compressedValue = copiedUrl.split("#plan=")[1]

  const allRequestUrls: string[] = []
  page.on("request", (req) => allRequestUrls.push(req.url()))

  await page.goto(copiedUrl)
  // Renders directly from the fragment — no re-paste, no re-click.
  await expect(page.getByTestId("plan-result")).toBeVisible()
  await expect(page.getByTestId("detected-engine-badge")).toHaveText("SQL Server")
  await expect(page.getByTestId("walstack-header-help")).toHaveAttribute(
    "href",
    "https://walstack.io/postgresql-performance-investigation?utm_source=planreader&utm_medium=tool&utm_campaign=header_professional_help",
  )
  await page.waitForTimeout(500)

  for (const url of allRequestUrls) {
    expect(url).not.toContain(compressedValue)
    expect(url).not.toContain("plan=")
  }
})

// Episode 17's own explicit testing requirement: "confirm the persistence
// mechanism itself never transmits stored data anywhere — this is a new
// code path that touches the same sensitive content the rest of the
// privacy architecture protects, so it needs its own explicit check, not
// an assumption that Episode 7's existing guarding covers it too." Drives
// the full save -> reload -> restore -> recent-plans-list round trip
// through IndexedDB with network interception active throughout.
test("Story 17.1/17.2: zero outbound requests across the full local-persistence round trip (save, reload, restore, browse recent plans)", async ({
  page,
}) => {
  await page.goto("/")

  const requests: string[] = []
  page.on("request", (req) => requests.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("postgres", "multi-way-join.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()
  // Past the debounce window so the session save actually lands before reload.
  await page.waitForTimeout(700)

  await page.reload()
  // A reload's own same-origin document/JS/CSS asset fetches are expected
  // and harmless (same reasoning as the listener-attached-after-goto
  // pattern above) — reset the log right after so the assertion below is
  // specifically about what happens from here on: loading the restored
  // session out of IndexedDB, clicking Restore, browsing recent plans, and
  // clearing saved data.
  requests.length = 0
  await expect(page.getByTestId("restore-session-banner")).toBeVisible()
  await page.getByTestId("restore-session-button").click()
  await expect(page.getByTestId("plan-result")).toBeVisible()

  await page.getByTestId("recent-plans-toggle").click()
  await expect(page.getByTestId("recent-plan-item").first()).toBeVisible()
  await page.getByTestId("privacy-details-toggle").click()
  await page.getByTestId("clear-saved-data-button").click()

  await page.waitForTimeout(300)
  expect(requests).toEqual([])
})

// Episode 14, Story 14.2: comparing two plans runs the exact same
// analyzePlanText/matchNodes pipeline twice, entirely client-side — this
// makes that explicit and regression-checkable rather than assumed, same
// reasoning as the Episode 17 test above.
test("Story 14.2: zero outbound requests while comparing two plans, including a synced-selection click", async ({ page }) => {
  await page.goto("/")

  const requests: string[] = []
  page.on("request", (req) => requests.push(req.url()))

  await page.getByTestId("paste-textarea").fill(loadFixture("postgres", "simple-seq-scan.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()

  await page.getByTestId("compare-toggle").click()
  await page.getByTestId("compare-paste-textarea").fill(loadFixture("postgres", "multi-way-join.json"))
  await page.getByTestId("compare-paste-submit").click()
  await expect(page.getByTestId("plan-comparison-view")).toBeVisible()

  await page.getByTestId("plan-graph").first().getByTestId("plan-node-card").first().click()
  await page.waitForTimeout(500)

  expect(requests).toEqual([])
})

// Episode 18, Story 18.5: two new input paths into the same client-side
// pipeline (a picked file, read via FileReader; a second real fixture
// pasted in) — each needs its own explicit check, same reasoning as every
// other new code path in this list, not an assumption that the paste-path
// guarding above covers them too.
test("Story 18.5: zero outbound requests when picking a file or pasting a second plan", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("paste-textarea")).toBeVisible()

  const requests: string[] = []
  page.on("request", (req) => requests.push(req.url()))

  await page.setInputFiles(
    "[data-testid='file-picker-input']",
    path.join(FIXTURES_ROOT, "sqlserver", "missing-index-recommendation.xml"),
  )
  await expect(page.getByTestId("plan-result")).toBeVisible()
  await page.waitForTimeout(300)

  // The paste box collapses to a "pasted · N lines" summary once analyzed
  // (design review) — expand it back to a real textarea before pasting a
  // second plan in.
  await page.getByTestId("paste-box-expand").click()
  await page.getByTestId("paste-textarea").fill(loadFixture("snowflake", "spill-to-remote-disk.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("detected-engine-badge")).toHaveText("Snowflake")
  await page.waitForTimeout(300)

  expect(requests).toEqual([])
})

// Episode 18, Story 18.11: PNG export produces a real downloadable file —
// a new user-triggered action producing output, exactly the kind of new
// code path this list requires its own explicit check for (same reasoning
// Episode 17 and Story 18.5 above both already used), not an assumption
// that canvas rendering being local implies export is too.
test("Story 18.11: zero outbound requests during a PNG export", async ({ page }) => {
  await page.goto("/")
  await page.getByTestId("paste-textarea").fill(loadFixture("postgres", "multi-way-join.json"))
  await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
  await expect(page.getByTestId("plan-result")).toBeVisible()

  const requests: string[] = []
  page.on("request", (req) => requests.push(req.url()))

  const downloadPromise = page.waitForEvent("download")
  await page.getByTestId("export-png-button").click()
  await downloadPromise

  expect(requests).toEqual([])
})

// Episode 36 release check — the funnel and referral links added in
// Episode 36 render plan-dependent CALLOUTS (which hand-off, which topic),
// but every URL must stay a fixed constant: no table, column or index name,
// query text or literal value from the plan may reach a link, and nothing
// may be requested while analyzing. Runs on the real captured samples,
// whose identifiers and literals are listed below, and opens every node so
// every snapshot-review hand-off variant renders.
const PLAN_DERIVED = {
  postgres: ["customers", "orders", "customer_id", "amount_cents", "orders_customer_id_idx", "C07", "C07-city3", "paid", "city", "country"],
  sqlserver: ["Customers", "Orders", "CustomerId", "IX_Orders_CustomerId", "PlanReaderCapture", "C07", "C07-city3", "paid", "Country", "City"],
}
const ALLOWED_CAMPAIGNS = new Set([
  "postgres_plan_handoff",
  "sqlserver_plan_handoff",
  "snowflake_plan_handoff",
  "postgres_snapshot_review",
  "creator_credit",
  "header_professional_help",
  "brand_byline",
])

for (const [engine, file] of [
  ["postgres", "captured-correlated-filter-nested-loop.json"],
  ["postgres", "captured-parallel-hash-join-sort-spill.json"],
  ["sqlserver", "captured-correlated-filter-key-lookup.xml"],
] as const) {
  test(`Episode 36: ${file} — no requests, and every outbound link is a fixed tagged URL with no plan-derived text`, async ({ page }) => {
    await page.goto("/")
    await expect(page.getByTestId("paste-textarea")).toBeVisible()
    const requests: string[] = []
    page.on("request", (req) => requests.push(req.url()))

    await page.getByTestId("paste-textarea").fill(loadFixture(engine, file))
    await page.getByRole("button", { name: ANALYZE_BUTTON }).click()
    await expect(page.getByTestId("plan-result")).toBeVisible()

    const hrefs = new Set<string>()
    const collect = async () => {
      const links = await page.evaluate(() =>
        [...document.querySelectorAll("a[href]")]
          .map((a) => ({ href: (a as HTMLAnchorElement).href, rel: a.getAttribute("rel") ?? "" }))
          .filter((l) => new URL(l.href).origin !== location.origin),
      )
      for (const link of links) {
        hrefs.add(link.href)
        expect(link.rel, link.href).toContain("noreferrer")
      }
    }
    await collect()
    // Open every node's detail panel (dispatching the click directly: an
    // open panel can cover the next card), so every hand-off variant renders.
    const cards = page.getByTestId("plan-node-card")
    const count = await cards.count()
    for (let i = 0; i < count; i++) {
      await cards.nth(i).dispatchEvent("click")
      await expect(page.getByTestId("detail-panel")).toBeVisible()
      await collect()
    }
    await page.waitForTimeout(500)

    expect(requests).toEqual([])
    expect(hrefs.size).toBeGreaterThan(0)
    // The PostgreSQL captures carry findings the snapshot review covers.
    if (engine === "postgres") expect([...hrefs].some((h) => new URL(h).pathname === "/snapshot")).toBe(true)
    for (const href of hrefs) {
      const url = new URL(href)
      expect(url.origin, href).toBe("https://walstack.io")
      expect(url.hash, href).toBe("")
      expect(url.searchParams.get("utm_source"), href).toBe("planreader")
      expect(url.searchParams.get("utm_medium"), href).toBe("tool")
      expect(ALLOWED_CAMPAIGNS.has(url.searchParams.get("utm_campaign") ?? ""), href).toBe(true)
      const decoded = decodeURIComponent(href)
      for (const token of PLAN_DERIVED[engine]) expect(decoded.includes(token), `${token} in ${href}`).toBe(false)
    }
  })
}
