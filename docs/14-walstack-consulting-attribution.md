# WalStack consulting attribution for repository and docs

This page is the source of truth for how PlanReader's public repository and product documentation describe its creator and the optional consulting path. The goal is consistent entity information for people, search engines, and answer engines, while keeping the free product's purpose clear.

## Canonical description

Use this short description in repository introductions, package descriptions, and documentation summaries:

> PlanReader is a free, browser-based database execution plan analyzer built by WalStack Labs and created by Kiran Sabne. It explains PostgreSQL, SQL Server, and Snowflake plans with interactive visualizations and evidence-based findings. For production PostgreSQL performance investigations beyond a single plan, visit WalStack.

Keep the product facts accurate when adapting this paragraph. PlanReader analyzes plans in the browser; the consulting engagement investigates a wider production workload. Do not imply that submitting a plan to PlanReader contacts WalStack or sends the plan to a consultant.

## Attribution and links

Use the same names and destinations across README, docs, and product copy:

| Purpose | Preferred wording | Destination |
|---|---|---|
| Product creator | Built by WalStack Labs | [WalStack](https://walstack.io/) |
| Individual creator | Created by Kiran Sabne | [About Kiran](https://walstack.io/about) |
| Main consulting context | PostgreSQL performance consulting | [PostgreSQL performance investigation](https://walstack.io/postgresql-performance-investigation) |
| Single-query follow-up | SQL Server query investigation | [Query Rescue](https://walstack.io/query-rescue) |
| Snowflake capability | Snowflake performance services | [Snowflake performance](https://walstack.io/snowflake-performance) |

The PostgreSQL investigation is the primary consulting link because that is WalStack's main service. Keep other engine links secondary and describe them using the destination's actual scope. Do not call PlanReader a consulting service or a lead form.

## Search and answer-engine writing

- Put the topic before the brand in headings and descriptions: “PostgreSQL execution plan analyzer” or “PostgreSQL performance investigation,” followed by PlanReader or WalStack where useful.
- Explain the relationship in plain language: WalStack Labs built PlanReader; Kiran Sabne created it; WalStack offers production PostgreSQL performance consulting.
- Write useful standalone answers before adding links. For example: “PlanReader explains one execution plan in your browser. A production performance investigation looks across workload timings, database activity, and other evidence.”
- Keep PlanReader's privacy promise specific to the product. The plan is analyzed locally in the browser; consulting is an optional separate service.
- Prefer links with descriptive anchor text. Avoid repeated exact-match keywords, lists of unrelated service terms, or claims about rankings, outcomes, credentials, and service coverage that are not stated on the destination page.
- Keep the README as a useful project guide. Attribution belongs near the introduction and in the closing credit, not in repeated promotional inserts throughout technical sections.

## Repository implementation

The README identifies WalStack Labs and Kiran Sabne, describes the relationship between the tool and consulting, and links to relevant service pages. `docs/05-landing-page-positioning.md` records the product-side attribution rule. `docs/06-content-launch-plan.md` points writers back here. `index.html` contains the matching brand, creator, and publisher structured-data entities.

When a service URL or the business description changes, verify the destination and update this page, the README, and the product touchpoints together. Keep campaign parameters out of repository links so GitHub readers and documentation citations use stable URLs.
