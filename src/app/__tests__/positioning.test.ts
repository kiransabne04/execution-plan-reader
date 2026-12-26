// Episode 8, Story 8.1 acceptance criteria: "Meta title/description and
// schema.org SoftwareApplication markup match the positioning brief
// exactly." Reads index.html directly rather than mounting anything, since
// this is checking a static document, not a React component — and it's a
// real regression guard against the exact copy ever silently drifting from
// docs/05-landing-page-positioning.md.

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { HERO_HEADLINE, HERO_SUBHEADLINE, SUPPORTED_ENGINES } from "../positioningCopy"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const indexHtml = readFileSync(path.join(REPO_ROOT, "index.html"), "utf-8")

const structuredData: Record<string, unknown>[] = [...indexHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
  .map(([, json]) => JSON.parse(json))

describe("Episode 8 positioning: index.html matches the brief exactly", () => {
  // Episode SEO-02, Story 02.1/02.3 (2026-09-17) superseded the 2026-09-12
  // meta title/description again, and Story 02.3 switched the schema.org
  // type from SoftwareApplication to the more specific WebApplication — see
  // docs/05-landing-page-positioning.md's own "superseded" notes on each.
  it("has the exact recommended meta title", () => {
    expect(indexHtml).toContain(
      "<title>Free SQL Execution Plan Analyzer | PlanReader</title>",
    )
  })

  it("has the exact recommended meta description", () => {
    expect(indexHtml).toContain(
      'content="Visualize PostgreSQL, SQL Server, and Snowflake execution plans. Get plain-English findings on slow queries in your browser, free and without signup."',
    )
  })

  it("uses the canonical www host consistently — canonical link, og:url, and JSON-LD url all agree", () => {
    expect(indexHtml).toContain('<link rel="canonical" href="https://www.planreader.dev/" />')
    expect(indexHtml).toContain('<meta property="og:url" content="https://www.planreader.dev/" />')
    for (const entity of structuredData) expect(entity.url).toBe("https://www.planreader.dev/")
  })

  it("identifies PlanReader as the site name", () => {
    expect(structuredData.filter((entity) => entity["@type"] === "WebSite")).toEqual([{
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "PlanReader",
      url: "https://www.planreader.dev/",
    }])
  })

  it("has schema.org WebApplication structured data with only factual properties — no fabricated ratings/users/downloads", () => {
    const schema = structuredData.find((entity) => entity["@type"] === "WebApplication")
    expect(schema).toEqual({
      "@context": "https://schema.org",
      "@type": "WebApplication",
      "@id": "https://www.planreader.dev/#app",
      name: "PlanReader",
      applicationCategory: "DeveloperApplication",
      applicationSubCategory: "Database Performance Tool",
      operatingSystem: "Any (web-based)",
      browserRequirements: "Requires JavaScript",
      url: "https://www.planreader.dev/",
      description:
        "Visualize PostgreSQL, SQL Server, and Snowflake execution plans. Get plain-English findings on slow queries in your browser, free and without signup.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      featureList: [
        "Plain-English explanation of execution plans",
        "Interactive node-graph visualization",
        "Support for Postgres, SQL Server, and Snowflake",
        "No signup required",
        "Client-side, privacy-preserving parsing",
      ],
      creator: { "@type": "Person", "@id": "https://walstack.io/#kiran", name: "Kiran Sabne", url: "https://walstack.io/about" },
      // Episode 36, Story 36.3 — product brand; publisher stays the practice entity walstack.io itself declares.
      brand: { "@type": "Brand", name: "WalStack Labs" },
      publisher: { "@type": "Organization", "@id": "https://walstack.io/#practice", name: "WalStack", url: "https://walstack.io" },
    })
    const forbiddenKeys = ["aggregateRating", "review", "ratingValue", "interactionCount", "userInteractionCount"]
    for (const key of forbiddenKeys) expect(schema).not.toHaveProperty(key)
  })
})

describe("Episode 8 positioning: hero copy matches the brief exactly", () => {
  it("has the exact recommended hero headline, and it contains 'execution plan'", () => {
    expect(HERO_HEADLINE).toBe("Paste your database execution plan. Get a plain-English explanation.")
    expect(HERO_HEADLINE).toContain("execution plan")
  })

  it("has the exact recommended subheadline", () => {
    expect(HERO_SUBHEADLINE).toBe(
      "Free, no signup. Works with Postgres, SQL Server, and Snowflake — paste your plan, see a visual breakdown of what's slow and why.",
    )
  })

  it("names all three supported engines", () => {
    expect(SUPPORTED_ENGINES).toEqual(["Postgres", "SQL Server", "Snowflake"])
  })
})
