# Platform

`platform` contains reusable AI desktop product infrastructure.

It must not depend on any product module. No file here should import from `products/*` or mention
product-specific business concepts. Products register themselves through the generated tables under
`products/generated` (manifests, agent seeds, services, shell registry).

## Areas

| Area | Contents |
| --- | --- |
| `desktop` | Electron host: main-process bootstrap, preload bridge, typed IPC, windows, native menu, tray, composition wiring. |
| `ui` | Product-neutral design system and reusable UI primitives. |
| `settings` | Generic settings schema and persistence adapters. |
| `storage` | Database access, cache governance, migrations, quarantine, repositories and file-backed persistence primitives. |
| `jobs` | Background job framework: runtime, handler registry, transport, archive, contracts. |
| `secrets` | Secret vault, encrypted blob storage, and channel credential storage. |
| `message-bus` | Cross-module message bus: contracts, runtime, store, IPC bridge, module-boundary guard. |
| `network` | Proxy-aware outbound HTTP and WebSocket adapters. |
| `notifications` | Notification contracts, runtime, store, desktop surface, IPC. |
| `product-registry` | Product discovery, manifest types, registry code generation, boundary guards, reserved routes, shell icon ids. |
| `workspace` | Workspace contracts and policies, panel/page registry, runtime, persistence. |
| `files` | Attachment handling and export primitives. |
| `home` | Home (Zodiac Hall) static snapshot contract and validator only — no page or data. |
| `i18n` | Generic internationalization helpers. |
| `observability` | Structured application log: one writer, in-writer rotation, redaction before write. |
| `time` | Time zone reading for server-side decisions: minutes-of-day in the configured zone. |
| `ai` | Model providers, model invocation, model defaults and compatibility, web search, product tool registry, and agent framework providers (currently DSH). |
| `channels` | Messaging channels: channel adapters, inbound/outbound, delivery and audit. |
| `contracts` | Generic platform contract types (query outcome, structured text). |
| `mcp` | MCP server mechanism (read-only, loopback). |
| `updates` | Application update checks: contracts, IPC, runtime. |

Every area above has code behind it. `files` and `observability` were declared placeholders earlier and
are now implemented; if a directory ever holds only a placeholder again, this table must say so rather
than list it as an area.

Adding a top-level area means updating this file in the same commit that creates the directory. A new
directory that is not listed here makes the table wrong the moment it lands.

## Directory Notes

- `desktop/main`: Electron main-process bootstrap and per-capability IPC handler modules.
- `desktop/main/composition`: main-process assembly wiring (including AI/agent composition points); framework implementations stay under `ai/agent/frameworks/`.
- `desktop/preload`: secure preload bridge.
- `desktop/ipc`: typed IPC channels, product IPC registry, task IPC envelope.
- `desktop/window`: window creation and lifecycle.
- `desktop/menu`: native menu construction.
- `desktop/tray`: tray integration.
- `ui/components`: product-neutral UI primitives (`loading` is the shared waiting standard).
- `ui/theme`: shared theme setup.
- `ui/icons`, `ui/images`, `ui/markdown`, `ui/time`, `ui/window`, `ui/shell`: shared renderer building blocks.
- `settings/schema`: settings schemas.
- `settings/store`: settings persistence adapters.
- `storage/cache-governance`: cache ownership rules and boundary guard.
- `storage/platformDatabase`: platform shared database factory, migrations and migration runner.
- `jobs/runtime`: job runner and scheduler.
- `jobs/registry`: job handler registration.
- `jobs/contracts`: job and run contracts.
- `jobs/transport`: job transport.
- `jobs/archive`: run archive and retention.
- `secrets/channels`: channel credential storage.
- `message-bus/boundary`: the cross-module boundary guard.
- `network`: `platformFetch` and `platformWebSocket` — the only allowed outbound transports.
- `workspace/registry`: workspace panel and page registration.
- `files/attachments`: the text file preview reader and its size cap.
- `observability/logging`: the single application log writer (rotation and redaction live inside it).
- `time`: **the only place that does time zone arithmetic** for server-side decisions (a day boundary, a minute of day).
- `ui/time`: display formatting only. It turns an instant into what the user reads; it does not decide what a day is.
- `desktop/main/shellTimeZone`: reads the configured zone from settings and passes it on. It does no arithmetic of its own.
  If a second place starts computing a day boundary or a minute of day, that is a regression: three modules here are
  complementary by role, not three alternative implementations.
- `workspace/runtime`, `workspace/persistence`: workspace runtime and its storage.
- `ai/providers`: model provider adapters and provider store.
- `ai/invocation`: model invocation orchestration and structured output parsing.
- `ai/model-defaults`: default model selection.
- `ai/model-compatibility`: model compatibility and provider runtime check types.
- `ai/product-tools`: product tool registry and bootstrap contracts.
- `ai/conversation-lane`: per-conversation FIFO serialization.
- `ai/web-search`: web search providers and routing.
- `ai/agent/roles`: platform-neutral fixed roles (Xiao Daotong, Zushiye) and their skills.
- `ai/agent/frameworks/<id>`: one directory per agent framework provider (currently `dsh`).
- `ai/agent/capabilities`: framework-neutral capability facade (the only import surface for products and shell).
- `ai/agent/contracts`: formal cross-framework contract — README only until a second real framework arrives.
- `channels/<provider>`: one directory per channel adapter (`discord`, `lark`, `qq`, `slack`, `telegram`, `wechat`).

## Routing And Navigation

There is no `platform/routing` layer, and there should not be a second one. Route, navigation, and
workspace-page registration are owned by:

- `product-registry/reservedRoutes.ts`: route ids reserved by the platform.
- `product-registry/generate.ts` and `validate.ts`: discovery and generation of the per-product registry.
- `product-registry/shellIconIds.ts`: the icon ids the shell accepts.
- `workspace/registry`: how a product registers workspace panels and pages.
- `apps/desktop-shell/src/renderer/src/shell/navigation/builtInNavEntries.ts`: built-in sidebar entries.
- `apps/desktop-shell/src/renderer/src/shell/navigation/mergeShellNavigation.ts`: merging built-in and
  product-contributed navigation.

## Dependency Rule

```text
platform -> packages only
products -> platform + packages
apps/desktop-shell -> platform + product manifests
```
