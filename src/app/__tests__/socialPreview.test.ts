// Episode 36, Story 36.5 — link previews (LinkedIn, Slack, X) for every
// static page. LinkedIn reads only Open Graph tags, caches the image by
// URL, and truncates long titles, so these are checked rather than trusted.
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(__dirname, "../../..")
const PAGES = [
  "index.html",
  "postgresql-execution-plan-analyzer.html",
  "sql-server-execution-plan-analyzer.html",
  "snowflake-query-profile-analyzer.html",
]

function meta(html: string, attr: "property" | "name", key: string): string | undefined {
  const re = new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, "\\$&")}"\\s+content="([^"]*)"`, "m")
  const multi = new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, "\\$&")}"\\s*\\n\\s*content="([^"]*)"`, "m")
  return (html.match(re) ?? html.match(multi))?.[1]
}

function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

describe.each(PAGES)("%s social preview", (page) => {
  const html = readFileSync(path.join(ROOT, page), "utf8")

  it("has every Open Graph field LinkedIn needs for a large image preview", () => {
    for (const key of ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:image", "og:image:alt"]) {
      expect(meta(html, "property", key), key).toBeTruthy()
    }
    expect(meta(html, "property", "og:image:width")).toBe("1200")
    expect(meta(html, "property", "og:image:height")).toBe("630")
  })

  it("points at an absolute, versioned image URL so a changed image isn't served stale from a preview cache", () => {
    const image = meta(html, "property", "og:image")!
    expect(image).toMatch(/^https:\/\/www\.planreader\.dev\/og-image\.png\?v=\d+$/)
    expect(meta(html, "name", "twitter:image")).toBe(image)
    expect(meta(html, "name", "twitter:image:alt")).toBe(meta(html, "property", "og:image:alt"))
  })

  it("keeps the title short enough not to be truncated in a feed", () => {
    expect(meta(html, "property", "og:title")!.length).toBeLessThanOrEqual(90)
  })
})

describe("homepage social preview", () => {
  const html = readFileSync(path.join(ROOT, "index.html"), "utf8")

  it("leads with the outcome and names the brand in the image description", () => {
    expect(meta(html, "property", "og:title")).toBe("PlanReader: find out why your SQL query is slow")
    expect(meta(html, "property", "og:title")!.length).toBeLessThanOrEqual(60)
    expect(meta(html, "property", "og:image:alt")).toContain("WalStack Labs")
  })

  it("the image file is exactly 1200x630", () => {
    expect(pngSize(path.join(ROOT, "public/og-image.png"))).toEqual({ width: 1200, height: 630 })
  })
})

// Story 36.5 — the preview image presents its findings as real output from
// real captured plans, so each quote must be exactly what the rules say.
describe("og-image findings are verbatim rule output", () => {
  it("every finding in scripts/og-image/og-image.html is produced by a captured sample", async () => {
    const { analyzePlanText } = await import("../analyzePlan")
    const { collectNodes } = await import("../../parsers/normalize")
    const root = path.resolve(__dirname, "../../..")
    const template = readFileSync(path.join(root, "scripts/og-image/og-image.html"), "utf8")
    const quoted = [...template.matchAll(/<div class="text">([^<]+)<\/div>/g)].map((m) => m[1].replace(/&amp;/g, "&"))
    expect(quoted.length).toBeGreaterThanOrEqual(3)
    const produced = new Set<string>()
    for (const f of [
      "postgres/captured-correlated-filter-nested-loop.json",
      "postgres/captured-parallel-hash-join-sort-spill.json",
      "sqlserver/captured-correlated-filter-key-lookup.xml",
    ]) {
      const result = analyzePlanText(readFileSync(path.join(root, "src/fixtures", f), "utf8"))
      for (const s of result.statements) for (const n of collectNodes(s.root)) for (const w of n.warnings) produced.add(w.shortText)
    }
    for (const q of quoted) expect(produced.has(q), q).toBe(true)
  })
})
