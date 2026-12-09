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

Built from the user's second reference on 2026-12-09 (`glow_orb (1).html`, a glowing glass orb),
scaled from 184px to 12px (×0.0652), with the outer light cut one step by the same day's decision
("reduce the glow"):

- **Ball:** a seven-stop radial gradient lit at 34%/28% — white 0% → clear core 10% → highlight 24% →
  mid 42% → body 62% → edge 80% → deep 100% — plus a 48%/46% clear-core layer, a 42%/20% glint and a
  bottom caustic patch. Every stop is derived from the tone; `white`/`black` are the two physical
  endpoints of the glass, not palette colours.
- **Glass shell:** a 1px bright rim (the reference's 2px scales to 0.13px; 1px is the smallest visible
  step at 12px), a weak white edge, top-left lighting, a bottom-right thickness shadow and bottom
  transmission. The light theme gets its own variant: darker ramp and a dark glass rim — white on
  white would eat the boundary.
- **Specular:** `::after`, 17%/12%, 30%×18%, −36°, no blur (the reference keeps it "small, bright,
  sharp").
- **Outer light (after the cut):** `::before` at `inset: -40%`, radial 40/20/7/2% fading by 74%;
  shadows `0 0 6px 1px` at 55% and `0 0 14px 4px` at 30%. No black drop shadow: there is no room for
  one at 12px.
- **Red ripple:** 12px → about 28px, start opacity .6, 1.8s loop; not played under
  `prefers-reduced-motion`.

Measured (1x, real palette and this stylesheet, headless render at 140×140; grey steps from the ball
edge): before the cut, +2/6/10/14px read 59/36/17/6; after it, 44/13/5/1 (light 57/18/7/2). From half
a metre away there is no haze left, yet the ball still reads as lit.

Contrast: on the dark card the weakest interior pixel is 4.98:1 (red), the rest 6.5–7.9; the light
card's body and edge are 5.2–6.2. **On a light card the white core and specular only reach 1.0–2.6:1**
— white on white is the physical ceiling, and the reference itself is an orb on a dark stage; there
the body and the dark glass rim carry it.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

**12px** diameter (before 2026-12-09 it was 8px plus a 1px ring, 10px in total). Outer light and
ripple are painted outside the box and take no layout space. The reference is a 184px orb: at 12px
the seven-stop ramp only has 6px of radius, and the reference's 1% (2px) bright rim becomes 8% of the
diameter — the proportions are exact, the weaker sphere feel is decided by size, not by a
copied-wrong ratio.
