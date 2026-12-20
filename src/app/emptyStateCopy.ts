// User-directed SEO follow-up: single source of truth for the empty-state
// H1/subheading, shared between the real React empty state
// (PlanReaderPage.tsx) and the static SEO snapshot baked directly into
// index.html (see that file's own comment on why a static copy exists at
// all — this is a 100% client-rendered SPA; the raw HTML response is
// otherwise `<div id="root"></div>`, invisible content to any crawler that
// doesn't execute JS). index.html can't import a TS module, so its own
// copy has to stay a literal, hardcoded string — but
// `seoSnapshot.test.ts` imports these same constants and asserts
// index.html's literal text still matches them exactly, so the two can
// never silently drift apart the way two independently-typed copies could.
export const EMPTY_STATE_HEADING = "Understand Your Database Execution Plan"

export const EMPTY_STATE_SUBHEADING =
  "Analyze PostgreSQL EXPLAIN plans, SQL Server Showplan XML and Snowflake operator profiles. Find expensive scans, bad estimates, spills, inefficient joins and other performance problems directly in your browser."

// Light hero above the tool (empty state only) — one line, not a pitch. The
// engine badges reuse the names from the supported-databases copy.
// Episode 36, Story 36.5 — outcome first ("why is it slow"), for visitors
// arriving from a LinkedIn post who don't yet know what a plan analyzer is.
export const HERO_TAGLINE =
  "Find out why a query is slow. Paste its execution plan for plain-English findings and an interactive graph — free, no signup, nothing leaves your browser."
export const HERO_ENGINES = ["PostgreSQL", "SQL Server", "Snowflake"]
export const HERO_SAMPLE_CTA = "Try a sample plan"
