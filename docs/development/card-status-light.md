[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← Docs](../README.md)

# Card status light

The 8px light in a card's title row renders `CardStatusLight` from
`@platform/ui/components/card-status-light`. Cards do not draw it themselves.

It is **not** `StatusPill`: a pill is a line of status text with a dot; this is one small light in a
card header, with no text and no line of its own.

## API

| Prop | Type | Why |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | The card's **current** state: normal / stale-or-degraded / read failed / not connected. A fifth value does not compile. |
| `ariaLabelKey` | `string`, optional | **Override** for the state word. Omit it and the component names itself from the platform table. |
| `resolveText` | `(key: string) => string`, optional | Resolver for the override key. Omit it and the platform resolver is used. |
| `className` | `string`, optional | Merged onto the root node (the component's own two classes stay). For call-site spacing only. |

The root node carries `data-card-status-light="<tone>"` (plus `data-tone`). Use it as the call-site
hook: `.card-name-row [data-card-status-light] { margin-left: 6px }`. **Position and spacing belong to
the call site — the component carries no margin.**

**The component resolves its own copy.** The state word (`ui.cardStatus.<tone>`) and the one-line
explanation (`ui.cardStatus.hint.*`) both come from the component's table, in both languages, read
through the shell language — so a call site is one line: `<CardStatusLight tone={tone} />`. Handing
that job to callers would mean every product writes its own four synonyms for the same four states.

## What the component does not do

- **No layout.** It renders an `inline-flex; flex: none` box; where it sits in the card header is the
  call site's decision.
- **No state.** `tone` is computed by the caller from the card's real state; the component never
  reads data and never remembers a previous tone.

## How it is painted

A **glowing glass orb** (the user's 2026-12-09 reference, `glow_orb (1).html`). The reference is 184px,
but 12px cannot be a proportional copy: the white core shrinks to 1.2px and the bright rim to 0.13px,
which reads as a dull disc on screen. So it is re-laid for 12px:

- **Seven-stop radial gradient** (lit at 34%/28%, **radius pinned to 6px**): white core 0–14% →
  highlight 45% → mid 65% → body 82% → edge 96% → deep 100%. The pinned radius matters: the default
  farthest-corner pushes "body" out to 9.6px, so a 12px ball never reaches it and shows only the core
  and highlight — that was the root cause of the dull look.
- **Body colour:** the tone keeps 90% (only 10% of the theme's strongest ink) — anything more looks
  grey at this size.
- **Glass shell:** the **outermost 1px is an opaque `deep` hard edge** (it blocks the outer light so the
  ball's boundary stops looking fuzzy); the white hairline moved one pixel inside (tone mixed 30% white,
  28% opaque), plus top-left lighting and bottom transmission; a 17%×13% specular (about 2×1.5px at 70%
  white), a small glint and a bottom caustic patch. The light theme presses the body to 72%.
- **Outer light (cut twice, now small):** `::before` at `inset: -24%`, but the first 80% is
  transparent — light starts only outside the ball edge so the two do not bleed into each other — then
  34/12/3% fading out; shadows `0 0 5px 1px` at 55% and `0 0 10px 3px` at 21%. Measured 32/4/1 grey
  steps at 2/6/10px from the ball edge, zero by 10px.
- **Red ripple:** 12px → 28px, start opacity .6, 1.8s loop; not played under `prefers-reduced-motion`.

Measured (1x, real palette and this stylesheet, 140×140): the weakest interior pixel on the dark card
is 4.54:1 (red), the rest 5.9–7.3; the light card's body and edge are 4.6–5.7. On a light card the
white core and specular sit near 1.0:1 — white on white is the physical ceiling, and the reference is
itself an orb on a dark stage. The outer light reads 32/4/1 grey steps at 2/6/10px from the edge and
reaches zero at 10px.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

**12px** diameter (before 2026-12-09 it was 8px plus a 1px ring, 10px in total). Outer light and
ripple are painted outside the box and take no layout space. The reference is a 184px orb: at 12px
the seven-stop ramp only has 6px of radius, and the reference's 1% (2px) bright rim becomes 8% of the
diameter — the proportions are exact, the weaker sphere feel is decided by size, not by a
copied-wrong ratio.
