[English](./architecture.md) | [中文](./architecture.zh-CN.md)

# Architecture

MacroBay is a local-first Electron application built as a generic platform plus removable product
shells and a shared capability layer. This page explains the parts a user or contributor needs to
understand; it is not an internal implementation manual.

![MacroBay architecture](./assets/macrobay-architecture-2026-12-22.png)

Interactive version (pan/zoom, light/dark theme):
[macrobay-architecture-2026-12-22.html](./assets/macrobay-architecture-2026-12-22.html). Static
vector: [macrobay-architecture-2026-12-22.svg](./assets/macrobay-architecture-2026-12-22.svg).
The 2026-10-22 diagram (`macrobay-architecture.html` / `.drawio` under
`docs-private/02-architecture/assets/`) is historical and describes the pre-split layout.

## Three layers plus the shell

```mermaid
flowchart TB
  subgraph Shell["apps/desktop-shell · generic shell"]
    Main["Electron main process"]
    Preload["preload bridge"]
    Renderer["React workspace shell"]
  end

  subgraph Product["products/crypto · product shell"]
    Manifest["product.manifest.ts<br/>id: crypto · notificationNamespace: market-intelligence"]
    Contracts["contracts/ · catalogs/"]
    Desktop["desktop/ pages & composition"]
  end

  subgraph Capabilities["capabilities/<name> · capability layer"]
    Packs["12 capability packs<br/>briefing · derivatives · event-watch · funds-ledger · intelligence<br/>macro-research · market-open · market-watch · retrospect<br/>sentiment · trading-desk · we-media"]
    Common["data-sources · settings-hub · shared-contracts<br/>shared-skills · generated"]
  end

  subgraph Platform["platform · generic layer"]
    Providers["model providers"]
    AIRun["ai · analysis-run · agent-hall"]
    Jobs["jobs"]
    Notifications["notifications"]
    Storage["storage · secrets"]
    Network["proxy-aware network"]
  end

  Renderer --> Preload --> Main
  Main --> Platform
  Shell -->|"generated registries"| Product
  Product -->|"enables capabilities<br/>@capabilities/<name>/ui, index"| Capabilities
  Capabilities -->|"platform APIs"| Platform
  Platform -.->|"reads generated registries + injected ports only"| Capabilities
```

- **Dependency direction is one-way:** `products/* → capabilities/* → platform/*`. Platform code
  does not import capability or product implementations; capability code does not import products.
- **The product is a shell.** It declares which capabilities are enabled, composes pages and routes,
  and owns product copy/contracts. Domain behavior lives in capabilities.
- **A capability never knows the product.** It must not hard-code a product id, product name,
  product route, or use `productId` for business decisions. Cross-capability access goes through
  public entries (`index.ts` / `ui/index.ts` / `browser.ts`), and data reads go through `readPorts`.
- **The platform only consumes generated registries and injected ports.** It does not import
  capability or product implementations (generated files under `capabilities/generated/` and
  `products/generated/` are the allowed aggregation point).

### `apps/desktop-shell`

The desktop host. It owns the Electron main process, the preload bridge, the React workspace shell,
window lifecycle, and the generic settings/agent/assistant pages. It loads products through a
generated registry; it does not know product-specific data sources or business rules.

Window chrome is part of the shell and is platform-specific: on Windows the app draws its own title
bar (application icon, application menu, search/layout controls, window buttons), while macOS keeps
the native title bar with traffic lights. Both platforms share one application-menu definition, so
adding, removing, or implementing a menu item is a single change.

### `products/crypto`

The bundled product shell (`productId: crypto`, display name 数字货币 / Crypto). A product directory
contains only:

- `product.manifest.ts` — product id, display name, version, description, enabled capabilities,
  shell contributions, service routes, default product agent, and (when needed) a notification
  namespace;
- `contracts/` — IPC method names, route shapes, default agent identity;
- `catalogs/` — product-level declarative catalogs (roles, notification approval/keys, analysis
  catalogs);
- `desktop/` — page composition, mount points, product theme copy, thin transport clients.

It does not contain collectors, storage, pipelines, jobs, analysis orchestration, or domain UI.
Those live in capabilities. See [Platform and products](./platform-and-products.md).

### `capabilities/<name>`

The capability layer holds domain behavior shared across products: source items, collection,
storage, analysis, cards/details, settings panels, agents, skills, and jobs. It contains 12
capability packs (each with `capability.manifest.ts`) plus common pieces:

- `capabilities/data-sources` — site-level data-source foundation (`kind: 'common'` manifest);
- `capabilities/settings-hub` — settings drawer shell (renderer only);
- `capabilities/shared-contracts` — shared pure contracts;
- `capabilities/shared-skills` — shared skills;
- `capabilities/generated` — build-time registries.

The build scans capability manifests and writes `capabilities/generated/*`: capability registry,
runtime assembly, read ports, jobs, tools, agent roles, analysis hooks/projections, settings
loaders, work-log actors, window loaders, and the source registry. Generated files are build
artifacts and must not be edited by hand.

### `platform`

Generic capabilities that any product can use:

- model providers and protocol handling;
- assistant and agent runtimes, including the analysis runner and agent hall;
- tools, MCP servers, and skills;
- jobs and scheduling (`job_runs` attributes each run by `capability_id`; `product_id` remains a
  historical compatibility column only);
- local storage and repositories;
- settings, secrets, notifications (with product notification-namespace mapping), and the message
  bus;
- proxy-aware HTTP and WebSocket adapters.

`platform` must not import `products` or capability implementations. That rule is what keeps the
shell usable when a product or capability is removed.

## Product and capability registration

The shell and platform read generated registries rather than importing implementations directly:

```bash
pnpm generate:products
pnpm generate:capabilities
```

The generators scan `products/*/product.manifest.ts` and `capabilities/*/capability.manifest.ts`.
Outputs under `products/generated/*` and `capabilities/generated/*` are build artifacts.
`pnpm dev`, `pnpm test`, `pnpm typecheck`, and `pnpm build` run the generators automatically.

A product can contribute:

- menu entries, workspace pages, home actions, window entries, and renderer boot modules;
- IPC routes (`serviceRoutes`);
- enabled capability ids (`capabilities`);
- default product-level agent identity;
- product copy and theme assets.

A capability contributes its own sources, settings panels, cards/surfaces, entrypoints/tools,
notifications, jobs, analysis hooks, settings, and runtime configuration through its manifest.
Removing a product removes its shell contributions; the generic shell and capability layer must
still work.

Notification event ids, approval tables, producer claims, and notification copy keys are stored data
and keep their signed namespace. A renamed product declares the legacy namespace explicitly through
`product.manifest.ts`'s `notificationNamespace` (for example `market-intelligence`) while its
identity, data directory, routes, and product database id use the new `productId` (`crypto`). The
platform maps the namespace to the product; old approvals and notifications are not re-signed or
migrated.

## Process boundary

```text
renderer  ── preload ──  main process  ──  local files / SQLite / outbound network
```

- The renderer does not receive raw provider credentials.
- Database access and outbound requests live in the main process or platform services.
- The preload layer exposes a typed, narrow API. New privileged capabilities require a platform
  contract, not an ad-hoc renderer fetch.

## Local-first data

The app keeps its state under the Electron `userData` directory:

```text
MacroBay/
  platform/        settings, model providers, agent/assistant databases
  logs/            local logs
  products/crypto/ product data
```

Provider credentials are stored through the platform secret store backed by Electron
`safeStorage`. The renderer sees only masked previews and readiness flags. A product-id rename keeps
old data readable through the platform's product-identity alias migration: the product registers
the legacy id (`market-intelligence` → `crypto`) at startup; the platform copies the old data
directory to `crypto` (old directory is kept) and migrates product-scoped database rows via
migration `0057_product_identity_aliases`, without dropping old data.

## Time and evidence

Market queries carry an explicit `asOf` boundary. Historical reads must not mix in records created
after that boundary. The same evidence records feed the dashboard, the analyst agent, and the
provenance view, so a number shown in a panel can be traced back to the record that produced it.

## Current limitations

- Channel integrations include send and receive adapters for Telegram, Slack, Discord, QQ and Lark;
  several can be enabled at once. WeChat is not connected yet.
- Installers ship with each release: arm64 and Intel `.dmg` files for macOS and an x64 installer for
  Windows; they are unsigned and not notarised, and there is no automatic update channel. Linux is not
  packaged yet.
- macOS is the primary development and build platform; the Windows installer ships but has not had a
  real-hardware install check, and Linux remains experimental.

See [Status and limitations](../reference/status-and-limitations.md).

## Next

- [Platform and products](./platform-and-products.md)
- [Privacy and security](./privacy-and-security.md)
- [Development setup](../development/setup.md)
