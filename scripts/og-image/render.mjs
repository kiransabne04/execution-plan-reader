// Renders scripts/og-image/og-image.html to public/og-image.png at exactly
// 1200x630 with the Playwright Chromium already installed for e2e tests.
// Usage: node scripts/og-image/render.mjs
import { chromium } from "@playwright/test"
import { fileURLToPath, pathToFileURL } from "node:url"
import path from "node:path"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "../..")
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(path.join(here, "og-image.html")).href)
await page.screenshot({ path: path.join(root, "public/og-image.png"), clip: { x: 0, y: 0, width: 1200, height: 630 } })
await browser.close()
console.log("wrote public/og-image.png")
