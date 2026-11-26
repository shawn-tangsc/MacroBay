[English](./drawer.md) | [中文](./drawer.zh-CN.md) | [← Docs](../README.md)

# Drawers

A side panel that slides over a page renders `Drawer` from `@platform/ui/components/drawer`. Do not
import antd `Drawer` directly, and do not hand-write widths.

The component wraps antd `Drawer` — focus trap, scroll lock, portal, mask, Esc and focus restore are
its job, not ours — and fixes the three things that had drifted across 16 call sites: the width, the
header, and the close control.

If closing the drawer can discard what the reader typed, the close behaviour is a matrix, not a
sentence: see [Closing a container that holds unsaved input](unsaved-changes.md).

## The component

| Export | Use it for |
| --- | --- |
| `Drawer` | One drawer: four sizes, two modes, three slots. |
| `DRAWER_SIZES` | The closed set: `['narrow', 'large', 'wide', 'full']`. |
| `DrawerSize` | `'narrow' \| 'large' \| 'wide' \| 'full'`. |
| `DrawerMode` | `'modal' \| 'inline'`. |
| `DrawerSide` | `'left' \| 'right'` — the geometry axis; **both modes** accept it (default `right`). |
| `DRAWER_CLOSE_KEY` | `ui.drawer.close`: the platform screen-reader name of the close control. |

```tsx
import { Drawer } from '@platform/ui/components/drawer'
```

Source: `platform/ui/components/drawer/`. Visual spec:
`docs-private/05-desktop/ui-audit/prototypes/2026-11-02-drawer-four-sizes.html`.

### Props

| Prop | Type | Required | Meaning |
| --- | --- | --- | --- |
| `open` | `boolean` | yes | Whether the drawer is on screen. |
| `onClose` | `() => void` | yes | Mask click, Esc (modal only) and the close control. |
| `size` | `DrawerSize` | yes | `narrow` 420, `large` 640, `wide` 860, `full` 1280. No default: every call answers it. |
| `mode` | `'modal' \| 'inline'` | **yes** | `modal` has a mask, locks focus and closes on Esc; `inline` sits in the page flow. Required: a default would silently drop the other axes that hang off it. |
| `side` | `'left' \| 'right'` | no, default `right` | Which edge the drawer sits on. **Both modes**: it changes geometry only — mask, focus, Esc and the container stay with `mode`. |
| `header` | `'titled' \| 'none'` | no, default `titled` | A titled header, or no header at all. |
| `titleKey` | `string` | with `header="titled"` | Header text, **as a key**. |
| `titleParams` | `Readonly<Record<string, string>>` | no | Values for `{name}` placeholders in the title. **Already formatted** strings only (`3`, `10–2`). |
| `ariaLabelKey` | `string` | with `header="none"` | The screen-reader name a headless drawer still needs. |
| `titleExtra` | `ReactNode` | no | Badge or action beside the title. Not a custom-header entry. |
| `footer` | `ReactNode` | no | Bottom action row. **Not passing it renders no row at all.** |
| `contentPadding` | `'default' \| 'flush'` | no, default `default` | `flush` for full-bleed content. |
| `children` | `ReactNode` | yes | Body. |
| `className` | `string` | no | Positioning only; it must not carry a width or layout. |
| `bodyClassName` | `string` | no | Mount point on the body node, passed to antd's `classNames.body`. Hang `container-type` on this class instead of `.ant-drawer-body`. **A class name only — never a style.** |
| `resolveText` | `(key: string) => string` | yes | The caller's text resolver, used for `titleKey` only. |

The width is `min(<size>px, 94vw)` inside the component. There is no `width`, no `style`, no
`styles`, no `mask`, no `closable`, no `placement` and no `getContainer`: each of those is how the
same drawer grew a twelfth width.

### Sizes

| `size` | Pixels | Use it for |
| --- | --- | --- |
| `narrow` | 420 | Settings panels, single-column forms |
| `large` | 640 | Two-column detail, inspectors |
| `wide` | 860 | Agent configuration, dashboard panels |
| `full` | 1280 | The widest immersive panel |

### Pass-through list

Only properties that change **when the content exists** are passed through; anything that changes
what it looks like belongs in the spec instead of being threaded through per call site.

| Prop | Why it exists |
| --- | --- |
| `destroyOnHidden` | Some drawers hold detail and filter state that must not survive closing. Undefined by default, so antd's own default applies and nothing implicit is added. |

`afterOpenChange` is deliberately **not** offered: no consumer needs it, and it does not answer the
lifecycle question — whether the content exists is unaffected by it.

`push` is the one prop outside that rule, because it does not describe how *this* drawer looks: it is
**how far this drawer moves when a nested drawer above it opens**. It is read off the drawer that
gets pushed — the parent — so `push={false}` belongs on the **outer** drawer; passing it to the inner
one only sets how far the inner drawer would move for its own children, and does nothing to the
parent. antd's default is 180px.

## Rules the component enforces

- **The close control is the component's.** It renders `IconButton` with `ui.drawer.close`, resolved
  from the component's own copy table (`drawerText.ts`) — not through your `resolveText`. That is
  deliberate: a resolver may return `''` for an unknown key, and an empty name leaves a button with
  no accessible name. The title still goes through your resolver.
- **Mask and focus lock belong to `modal`.** It dims the page, locks focus and lets antd handle Esc;
  no boolean controls any of the three. The mask **colour** is not a per-drawer choice: it is the
  shared `--scrim` token, and the theme hands antd the same rgba as `colorBgMask` — one value for
  antd's masks and for a layer you draw yourself (`tokens.test.ts` holds that ratchet).
- **`inline` stays out of the focus model.** Opening it **moves no focus** (the reader is working on
  the page; pulling them into the panel loses their place), it locks nothing and draws no mask, and
  while it is open Esc is listened for on the document so it closes even when focus is elsewhere.
  Closing leaves focus where it was. These are fixed per mode, not call-site switches. It also
  **omits `aria-modal`**: with no mask, claiming the rest of the page is unavailable is false; the
  modal branch keeps `aria-modal="true"`.
- **No footer means no footer row** — not an empty wrapper kept for spacing.
- **Two header states only.** `header="none"` still requires `ariaLabelKey`: an unnamed dialog is
  announced as "dialog".
- **The body class is a mount point, not a second padding.** `bodyClassName` only names the body
  node, so a caller hangs `container-type` on a class of ours instead of `.ant-drawer-body`.
  Platform styles declare **nothing** for that class: padding still comes from the `--default` /
  `--flush` rules and the scroll container is still antd's body. Declaring anything there would let
  a caller change body padding — and a second source of "body padding" is how the classes drifted
  before.

## How to verify a page that uses it

1. **Width**: in DevTools the content wrapper resolves to the size's pixels, and never to a value
   you passed in. On a narrow window it caps at `94vw`.
2. **Close**: the top-right control is keyboard reachable and its announced name is
   "关闭抽屉" / "Close drawer" — not a key, not empty.
3. **Mode**: a `modal` drawer darkens the page and closes on Esc; an `inline` drawer has no mask and
   does not trap focus. In the DOM the panel carries `aria-modal="true"` for `modal` and no
   `aria-modal` at all for `inline`.
4. **Footer**: a drawer with no footer shows no empty strip at the bottom.

## A product's own drawer shell is not this component

Market intelligence renders `MiSideDrawer`
(`products/market-intelligence/desktop/pages/intelligence/MiSideDrawer.tsx`), a hand-drawn shell
whose two tiers do **not** mirror the platform ones:

- **`inline`** (a pane-sized detail drawer that covers half of its own container): **has a mask**.
  It reads `var(--scrim)`, a click on the mask closes it, and the rest of the container is `inert`
  while it is open. It carries **no** `aria-modal`: the mask covers the container only, so the shell
  navigation around it stays clickable, and the panel's `role="complementary"` is not a host this
  attribute means anything on. `inert` is what draws the line.
  On close it **releases that `inert` first and only then hands focus back** to the trigger — the
  trigger usually sits inside the subtree that was inert, and focusing into an inert subtree is a
  no-op, which is how focus used to fall back to `body`.
- **`overlay`** (a second layer opened from inside another drawer): **no mask**, and no
  `aria-modal`. That is the agreed exception, not an omission: the layer underneath is the one the
  reader opened a moment ago, and dimming it again reads as having changed page.

Do not unify the two tiers without reversing that decision, and do not read the platform `inline`
mode above as the same thing — it sits in page flow and covers nothing, which is why it has no mask.
