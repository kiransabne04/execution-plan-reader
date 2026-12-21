// Episode 36, Story 36.5 release check — a pre-existing bug made each
// landing page's primary button invisible after hydration (inline no-JS
// `.landing-page a` color outranked `.landing-page__cta`). Only a real
// browser, after hydration, shows it.
import { test, expect } from "@playwright/test"

for (const path of ["/postgresql-execution-plan-analyzer.html", "/sql-server-execution-plan-analyzer.html", "/snowflake-query-profile-analyzer.html"]) {
  test(`${path}: the primary CTA's text is readable on its background, and the H1 does not overlap itself`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(path)
    const cta = page.getByTestId("analyzer-cta")
    await expect(cta).toHaveText("Analyze your plan free")
    const { color, background } = await cta.evaluate((el) => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }))
    expect(color).not.toBe(background)
    expect(color).toBe("rgb(255, 255, 255)")
    const h1 = await page.locator("h1").evaluate((el) => ({ fontSize: parseFloat(getComputedStyle(el).fontSize), lineHeight: parseFloat(getComputedStyle(el).lineHeight) }))
    expect(h1.lineHeight).toBeGreaterThanOrEqual(h1.fontSize)
  })
}
