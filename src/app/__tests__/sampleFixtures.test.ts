// Episode 36, Story 36.1 — the in-app samples must be what they say they
// are, and must keep showing the findings their descriptions promise.
import { existsSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { collectNodes } from "../../parsers/normalize"
import { analyzePlanText } from "../analyzePlan"
import { SAMPLE_FIXTURES } from "../sampleFixtures"

const ruleIds = (text: string) =>
  new Set(analyzePlanText(text).statements.flatMap((s) => collectNodes(s.root).flatMap((n) => n.warnings.map((w) => w.ruleId))))

describe("SAMPLE_FIXTURES", () => {
  it("captured samples come from the capture scripts' output files", () => {
    for (const sample of SAMPLE_FIXTURES.filter((s) => s.captured)) {
      expect(sample.filename).toMatch(/^captured-/)
      expect(existsSync(path.resolve(__dirname, `../../fixtures/${sample.engine}/${sample.filename}`))).toBe(true)
      expect(existsSync(path.resolve(__dirname, `../../../scripts/capture-samples/${sample.engine}/PROVENANCE.md`))).toBe(true)
    }
  })

  it("a sample that isn't captured says so", () => {
    for (const sample of SAMPLE_FIXTURES.filter((s) => !s.captured)) {
      expect(sample.provenance.toLowerCase()).toContain("hand-written")
    }
  })

  it("the Postgres sample shows the estimate error and the repeated inner scan it describes", () => {
    const sample = SAMPLE_FIXTURES.find((s) => s.engine === "postgres")!
    const root = analyzePlanText(sample.text).statements[0].root
    expect(ruleIds(sample.text).has("bad-row-estimate")).toBe(true)
    expect(Math.max(...collectNodes(root).map((n) => n.loops ?? 0))).toBe(1000)
  })

  it("the SQL Server sample fires the key lookup finding it describes", () => {
    const sample = SAMPLE_FIXTURES.find((s) => s.engine === "sqlserver")!
    expect(ruleIds(sample.text).has("key-lookup-explosion")).toBe(true)
  })
})
