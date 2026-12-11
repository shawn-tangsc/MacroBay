# Renderer startup budget (measured 2026-12-11)

What is left in the renderer's **first-screen** module graph, and why it cannot be cut by lazy
loading. Written so the next person who thinks "just defer this one thing" sees the floor first and
does not re-measure it from scratch.

## How to measure

Bundle the renderer entry with esbuild and read the entry chunk's inputs (CSS and `?raw`/`?url`
stubbed). Count bytes **by subtree**, and attribute only the subtree you actually moved — a
splitting run also splits pre-existing dynamic chunks, so the raw entry delta overstates any one
change.

## Floor table (entry: 1,536 KB, 186 modules, 52 chunks)

| Block | KB | Why it cannot be cut by lazy loading |
|---|---:|---|
| react-dom (development build) | 970 | Only exists in dev; the packaged build does not contain it. |
| shell/model-service | 181 | `AppShell.tsx` calls `useModelServiceProviders()` at the top and passes `providers` into pages. Deferring it means moving provider acquisition into each consumer — a data-flow refactor (per-consumer subscriptions, first-frame empty providers), not a `lazy()` call. |
| shell/other | 153 | Shell skeleton: navigation, state views, workspace client, floating button, i18n. Needed on first paint. |
| shell/workspace | 139 | Tab host and workspace client; the first screen renders inside it. |
| shell/settings (residual) | 17 | Declarations and shell left after the settings panes were deferred. |
| antd residual / platform-ui / scheduler | ~38 | First-screen skeleton and status views use them. |

Already deferred and no longer in the entry: settings panes (344 KB), `AgentPage` (556 KB) and the
assistant page. The zodiac hall and the intelligence page were **already** in product-page dynamic
chunks — deferring them yields 0, so do not "cut" them again.

## Consequence

Dev startup (`window-created → renderer-loaded`) is dominated by the development React build (970 KB
of source, plus per-module transform) — a dev-only cost. Judge product startup on a **packaged**
build; do not compare a dev improvement with packaged numbers, in either direction.

The only remaining attributable cut is `model-service` + its `platform/ai` dependency, and it costs a
data-flow refactor. Until packaged startup says otherwise, treat this table as the floor.
