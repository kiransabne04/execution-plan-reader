# PlanReader — Landing Page Positioning Brief

**Update (2026-12-26), repository attribution**: the public README and documentation now describe PlanReader as built by WalStack Labs and created by Kiran Sabne, with a clearly separate link to WalStack's production PostgreSQL consulting. See `docs/14-walstack-consulting-attribution.md` for the consistent wording and destinations.

**Update (2026-09-17), Episode SEO-02 (Story 02.1/02.3), user-directed**: the meta title, meta description, and the on-page `<h1>`/subheading below were superseded again — see each section's own note. The schema.org type was also changed from `SoftwareApplication` to the more specific `WebApplication` (Story 02.3), keeping the same factual-only property set (no ratings/review/user/download counts were ever added).

**Update (2026-09-12), user-directed SEO pass**: the meta title, meta description, and the schema.org `url`/`description` fields below were superseded by a later, more search-intent-targeted brief — see each section's own note. The hero headline/subheadline below are historical record of the Episode 8 brief for a hero component that no longer exists (Episode 19 retired the marketing hero — see `docs/BACKLOG-STATUS.md`'s Episode 19 entry). A real, current on-page `<h1>`/subheading pair — using NEW wording from that same SEO pass, not this section's original text — now exists in the app itself for the first time (`PlanReaderPage.tsx`'s empty first-load canvas state), closing this doc's own checklist item 1 below, which previously had no `<h1>` anywhere to satisfy it at all.

**WalStack attribution**: PlanReader's app byline and structured data credit WalStack Labs and Kiran Sabne. The repository README and product documentation use the same relationship and link to relevant WalStack consulting pages. See `docs/14-walstack-consulting-attribution.md` for approved wording and URL guidance. Keep PlanReader's product identity primary; describe consulting as an optional next step for workload-level issues.

## The disambiguation problem

"PlanReader" reads as generic outside a database context — it could plausibly be a financial-planning app, a document reader, a project-planning tool, or a fitness/meal-plan app. The pattern that generically-named dev tools use to solve this is consistent: front-load the *category* in the very first words a person or a crawler sees (hero headline, title tag, meta description), then use the subheadline to name the concrete input/output so intent is unambiguous within seconds — never rely on the name alone to carry meaning. The category noun ("execution plan") has to appear before any scroll, any click, and ideally before the fold.

## Recommended hero headline

**"Paste your database execution plan. Get a plain-English explanation."**

This leads with the exact noun phrase ("execution plan") a confused developer would already have in their head from an error message, a Slack thread, or a senior engineer's advice — it mirrors their own internal language rather than introducing new terminology.

## Recommended subheadline

**"Free, no signup. Works with Postgres, SQL Server, and Snowflake — paste your plan, see a visual breakdown of what's slow and why."**

This does three jobs at once: kills signup-friction anxiety immediately (the #1 objection every competitor's pricing/signup page has to overcome), names the supported engines so a visitor self-qualifies in one glance, and previews the output format (visual + explanation) so expectations are set before they paste anything.

## Recommended meta title

~~`PlanReader — Explain Any Database Execution Plan in Plain English`~~ — ~~superseded (2026-09-12)~~:

~~`PostgreSQL, SQL Server & Snowflake Execution Plan Analyzer | PlanReader`~~ — **superseded (2026-09-17, Story 02.1)**:

`Free SQL Execution Plan Analyzer | PlanReader`

The homepage targets the general SQL execution plan analyzer query. The engine-specific pages have their own titles and are linked from Supported Databases.

## Recommended meta description

~~`Paste a raw Postgres, SQL Server, or Snowflake execution plan and get a free, plain-English explanation plus a visual node-graph — no signup, nothing stored.`~~ — ~~superseded (2026-09-12)~~:

~~`Free execution plan analyzer for PostgreSQL, SQL Server and Snowflake. Visualize query plans, detect performance problems and understand slow queries. Private, client-side analysis.`~~ — **superseded (2026-09-17, Story 02.1)**:

`Visualize PostgreSQL, SQL Server, and Snowflake execution plans. Get plain-English findings on slow queries in your browser, free and without signup.`

The description names all three engines and explains what the tool returns, where it runs, and whether it costs anything.

## Recommended on-page heading and supporting text

`SQL Execution Plan Analyzer`

`PlanReader turns PostgreSQL EXPLAIN output, SQL Server Showplan XML, and Snowflake Query Profiles into an interactive graph with plain-English findings. Analysis runs in your browser.`

The heading and supporting text appear in both the React empty state and the initial HTML. The homepage also includes plan-reading guidance, a measured example from the captured PostgreSQL sample, and links to the engine guides.

## Recommended schema.org structured data

Both structured-data entities use the canonical homepage URL `https://www.planreader.dev/`. The `WebApplication` description matches the homepage metadata. The separate `WebSite` entity supplies PlanReader as the site name.

The application entity describes a free browser tool, including its JavaScript requirement, supported engines, and creator. The current markup lives in `index.html` and is checked by `src/app/__tests__/positioning.test.ts`.

## On-page disambiguation checklist (beyond hero/meta)

- First `<h1>` on the page must contain "execution plan," not just "PlanReader" — screen readers, SEO crawlers, and skimming humans all benefit from this being redundant with the headline rather than relying on it alone.
- The paste box's placeholder text should show a truncated real example (e.g. the first couple of lines of a Postgres JSON plan) so the input format is self-evident without reading instructions — this also does double duty as an implicit "yes, this is the right kind of tool for what you have" confirmation.
- Engine logos/names (Postgres elephant, SQL Server, Snowflake) visible above the fold, since a visitor arriving from a Snowflake-specific search needs to confirm relevance in under two seconds — this is the single fastest disambiguation signal available, faster than reading copy.
- Footer/about section should explicitly connect PlanReader to Kiran's existing execution-plan video series and blog post, both for content-funnel purposes and because it signals real domain credibility (a generic-sounding name benefits disproportionately from an identifiable, credentialed author standing behind it) to a skeptical first-time visitor deciding whether to paste something sensitive.
- **Privacy statement belongs at the paste box, not just in a footer/docs link.** A real case from a close competitor (PEV2) is instructive: a team refused to use the hosted tool for internal plans even after confirming it was technically capable of running entirely locally, purely because the version they'd naturally land on stored plans server-side by default, and that default was what shaped their trust decision — not the tool's actual capability. The lesson: don't rely on a privacy policy page to carry this. A one-line, plainly worded statement ("Nothing you paste here is sent anywhere or stored — this runs entirely in your browser.") should sit directly above or beside the paste box itself, visible before the first paste, since that's the moment the trust decision actually gets made.
