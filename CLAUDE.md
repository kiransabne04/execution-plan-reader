## Commands
- `npm run dev` — start dev server
- `npm test` — vitest unit/component tests
- `npm run test:e2e` — playwright
- `npm run lint`

## What this project is
PlanReader: a free, no-signup web tool that explains raw database execution plans
(Postgres, SQL Server, Snowflake) in plain English with an interactive node-graph
visualization. Full context in `docs/03-prd-v1.md` and `docs/04-technical-spec-v1.md`.

## Architecture summary
Three engine-specific parsers (`src/parsers/postgres`, `src/parsers/sqlserver`,
`src/parsers/snowflake`) compile to a shared `PlanNode` model (`src/parsers/normalize.ts`).
A rule engine (`src/rules/`) operates on `PlanNode`, producing `Warning[]`.
Graph rendering and all interactivity (`src/graph/`) is React Flow + dagre.

**The rule-based path is 100% client-side. No network calls may be added to
`src/parsers/`, `src/rules/`, or `src/graph/` without an explicit architecture
discussion first — see `.claude/skills/privacy-architecture/SKILL.md`.**

## Relevant skills (read before touching the matching directory)
- `.claude/skills/postgres-plan-parsing/` — `src/parsers/postgres/`
- `.claude/skills/sqlserver-plan-parsing/` — `src/parsers/sqlserver/`
- `.claude/skills/snowflake-plan-parsing/` — `src/parsers/snowflake/`
- `.claude/skills/plan-normalization/` — `src/parsers/normalize.ts`, operator mapping tables
- `.claude/skills/rule-engine-authoring/` — `src/rules/`
- `.claude/skills/graph-visualization/` — `src/graph/`
- `.claude/skills/canvas-rendering-performance/` — `src/graph/canvas/` (large-plan canvas rendering, hit-testing, accessibility fallback)
- `.claude/skills/operator-glossary-content/` — `src/graph/glossary/` (plain-language operator definitions)
- `.claude/skills/privacy-architecture/` — any network call, logging, or error-handling change, anywhere

## Conventions
- Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`)
- Every parser or rule change needs a corresponding fixture in `fixtures/`
- Never log or include raw pasted plan content in an error message (see privacy-architecture skill)
- One branch per story, named after the episode/story it implements
  (e.g. `feat/1.1-postgres-json-parser`)

## Current focus
**Check `docs/BACKLOG-STATUS.md` first** — it's the live record of what's actually built, in progress, or not started. Don't assume story completion based on episode order in `08-episodes-and-stories.md` alone; that doc is the stable spec, `BACKLOG-STATUS.md` is the current state layered on top of it.

To add new work: follow `docs/STORY_TEMPLATE.md`. New stories don't require editing this file — `BACKLOG-STATUS.md` is the single place that changes as work is added or completed.

## Full doc index
- `docs/00-memory-map-and-context.md` — **read this first in a new session**: decisions worth remembering, terminology, doc index, skills index
- `docs/01-competitive-analysis.md`
- `docs/02-feature-prioritization-moscow.md`
- `docs/03-prd-v1.md`
- `docs/04-technical-spec-v1.md`
- `docs/05-landing-page-positioning.md`
- `docs/06-content-launch-plan.md`
- `docs/14-walstack-consulting-attribution.md` — repository and documentation attribution for WalStack consulting; source of truth for its public-facing wording and links
- `docs/07-additional-tool-limitations.md` — real-world evidence behind many edge cases
- `docs/08-episodes-and-stories.md` — the buildable backlog (stable spec)
- `docs/09-local-dev-setup.md`
- `docs/10-node-stats-field-catalog.md` — per-engine field mapping for predicates, indexes, joins, costs, buffers, spill, cache, time, rows; authoritative source for the detail panel's data model
- `docs/BACKLOG-STATUS.md` — **live status, check every session**
- `docs/STORY_TEMPLATE.md` — how to add new work
