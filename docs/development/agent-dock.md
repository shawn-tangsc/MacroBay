[English](./agent-dock.md) | [中文](./agent-dock.zh-CN.md) | [← Docs](../README.md)

# Agent dock

The global Agent entry point — the round control in the window's bottom-right — renders
`AgentDockHost` from `@platform/ui/components/agent-dock`. Products do not draw it themselves, and the
host does not open anything by itself: the click belongs to the product.

## Two exports, one component

| Export | Who calls it | What it does |
| --- | --- | --- |
| `AgentDockHost` | The shell (`AppShellView`, next to the page area) | Draws the chrome: drag and clamp, edge-aware panel placement, open/close, focus return, `aria-expanded`, `data-agent-floating-button`. |
| `registerAgentDockContent` | A product, once at assembly time | Hands over **what a click does** (`onActivate`), an icon and the button's accessible name. Returns an unregister function. |

The host owns **the button only**. It holds no panel and draws no content: what opens on a click is
the registrant's decision — today the DSH embed drawer, not the product's old conversation panel.
`onActivate` is required, so "a button that renders but does nothing" cannot be built.

**The icon may be an image.** The product hands over a component or an `<img>`; the host owns the
size (56 / 44) and gives images a circular frame with `object-fit: cover`. If the image fails to
load the host falls back to the line icon — never an empty circle.

**No registration means nothing renders.** Not an empty frame, not a disabled button: the host
returns `null`. Delete `products/<id>` and the platform still starts; this position simply stops
existing.

## One dock, one content

`AgentDockHost` takes `activeProductId` — the product the current page belongs to. Two products
registered at once still show one entry: the one whose page is open. On a page that belongs to no
product (a built-in page such as the embedded view), the dock appears only when exactly one product
registered; with two it is ambiguous, so nothing shows.

The registry is keyed by `productId`, so re-registering replaces rather than stacks.

## Which pages, judged by page kind

The shell decides, not CSS:

- workspace pages, including embedded views (the embedded drawer returns focus to this control on
  close) — **shown**;
- settings, preferences, model service, notification center — **not shown**, they are configuration
  surfaces;
- product not installed or not enabled — **gone**;
- narrow tier — the same control, 44px; what it opens is still the product's bottom sheet, which
  `onActivate` reaches.

## Two tiers, one control

The same round control, one size smaller — **56px in the wide tier, 44px in the narrow one**, with a
16px / 12px page margin. Both are draggable, both clamp inside the viewport, both carry
`touch-action: none` (a touch drag must not scroll the page), both hide while the panel is open and
return focus to themselves when it closes. The narrow tier is **not** a second, bottom-centre form:
that capsule is a product-side control, and it is being removed.

The dragged position is component state and nothing else: a reload (or a re-mount) is back at the
default corner. Do not add persistence without a design decision.

In the narrow tier the panel is still the product's bottom sheet (decided 2026-11-24), so the
host never renders a panel in either tier: the registration supplies `onActivate`, which the button
calls.

## Mask, layers and the side-step

The host paints **above page content, tab content, product drawer panels and antd's drawer mask
(1000)**, and **below the context menu (1200)**: user decision 2026-12-10, "this floating control
should sit on the top layer". The value comes only from `--layer-agent-dock` (1180) in
`platform/ui/tokens/tokens.css`; a literal z-index here would be a second layering table.

One thing this cannot do, and the component must never claim it does: a native `WebContentsView`
always paints above the web layer, so a web z-index cannot beat it. The shell's agent drawer
(`agentDock.tsx`, `useBypassDrawerOpen`) still hides this control while its own drawer is open; when
a tab hosts the native view and the two rectangles overlap, the view covers the control. That is the
native layer's nature, not a mis-set layer.

## The close control is the component's

`IconButton` with `ui.agentDock.close` from `agentDockText.ts`. The button's own accessible name is
the product's key, resolved by the resolver the product hands over with it — the platform cannot read
a product copy table, and a key with no resolver renders an unnamed button.

## Class names

`agent-dock__*` belongs to this component and is declared only in `agentDock.css`. The shell and
products must not declare it: same specificity means load order decides, with no compile error and
only a visual consequence.

## Not expressible with `IconButton`

The round control is 56px, draggable and carries `aria-expanded`; `IconButton` is a closed 22/24
pair with no drag or expanded state. So this one control is hand-written, and it is the only place
that writes `data-agent-floating-button`.
