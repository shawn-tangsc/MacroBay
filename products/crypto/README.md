# Crypto

The bundled MacroBay product: a traceable crypto market workbench.

The product is the **shell** for this vertical. It registers itself through
[`product.manifest.ts`](./product.manifest.ts), enables the capability packages it needs, and owns
only the pages, copy and contracts a reader sees. Sources, ingestion, analysis, storage and jobs
live in `capabilities/*`; the reusable engine lives in `platform/*`. The dependency direction is
one-way: `products/* → capabilities/* → platform/*`.

## What it owns

| Path | Responsibility |
| --- | --- |
| `product.manifest.ts` | The only registration surface: product id `crypto`, display name 数字货币 / Crypto, enabled capabilities, agents, service routes and shell entries (menu page, home actions) |
| `catalogs/` | Product-level data only: agent role rows, analysis model vocabulary, analysis-run request identity, signal policy, notification approvals / event keys / producer claims |
| `contracts/` | Product-level IPC and service-route contracts, product agent declarations, analysis workspace contracts |
| `desktop/` | Product UI: `pages/intelligence`, `home`, `settings/intelligence-sources`, shared i18n, styles and navigation |
| `product.manifest.test.ts` | Manifest guard |

There is no product-side `service/`, `application/` or `jobs/` layer: that work lives in
`capabilities/*`, and generic runtimes (jobs, notifications, model calls, analysis runs) live in
`platform/*`.

## What it enables

The manifest enables twelve capability packages under `capabilities/`:

- `briefing`, `derivatives`, `event-watch`, `funds-ledger`, `intelligence`, `macro-research`,
  `market-open`, `market-watch`, `retrospect`, `sentiment`, `trading-desk`, `we-media`

Each capability owns its own agents, skills, sources, storage, setting surfaces, UI and work
records. It is declared by its `capability.manifest.ts` and read through its public entry
(`index.ts` for runtime, `ui/index.ts` for the renderer). A capability does not know about the
product.

## Data sources

Source definitions are not product files:

- source items are declared by the capability that owns them: `capabilities/<name>/capability.manifest.ts`
  (`sources`; entries live in `capabilities/<name>/sources/entries.ts`), so one item has one owner
- site-level provider data (credentials, rate limits, health, provider sites) stays in
  `capabilities/data-sources/` (`application/providerSites.ts`, `application/providerRegistry.ts`)
- calendar feeds stay in `capabilities/event-watch/macro-calendar/calendarFeedRegistry.ts`
- the build aggregates declared sources into `capabilities/generated/sourceRegistry.ts`
  (`sourceCatalogEntries` + `providerSourceItems`); do not edit generated files by hand
- consistency is audited at build time by `platform/capability-registry/sourceAudit.ts`
  (`auditSourceRegistries`, invoked by the capability registry generator); unit coverage lives in
  `platform/capability-registry/capabilityRegistrySync.test.ts`

A source that is not declared in the registries must not appear in settings, the dashboard, or the
calendar.

## Compatibility notes

- Notification event ids, approval rows, producer claims and copy keys still use the
  `market-intelligence` namespace. It is a compatibility namespace declared on the manifest
  (`notificationNamespace`), not the product identity: the product id and directory are `crypto`,
  and old notification records and signed approvals are not migrated.
- Job ownership is recorded by `capabilityId`. `job_runs.product_id` is a historical column kept for
  reading old rows, not an ownership field.

## Public docs

- [Product overview](../../docs/product/overview.md)
- [Analysis workflow](../../docs/product/analysis-workflow.md)
- [Traceability](../../docs/product/traceability.md)
- [Analyst agent](../../docs/product/analyst-agent.md)
