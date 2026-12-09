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

A **glowing bead**, not a flat disc (user, 2026-12-09: "the light is still not bright enough"):

- **Core:** a radial gradient. The centre is a hot spot `color-mix(in oklab, <tone> 45%, white)`;
  the rim returns to the tone colour. `white` appears exactly once — it is the physical ceiling, not
  a palette colour, and both themes' centres move toward it.
- **Rim colour:** the tone token mixed one step toward the theme's strongest ink — 35% in the dark
  theme (brighter), 15% in the light theme (lifting toward white on a white card is fading). Colour
  sources stay `--success` / `--caution` / `--danger` / `--muted`.
- **Glow:** three `box-shadow` layers (10 / 18+2 / 23+3px, 80% / 45% / 34%) derived from the rim
  colour. All four tones carry it; red is brightest, green and amber share a step, grey is weakest.
  The outer two carry spread: a large blur on an 8px dot spreads its energy over tens of times the
  area — 30px of plain blur leaves 1–2 grey steps at the edge, so the Δ≥8 diameter stays at 20px.
- **Red ripple:** the concentric ring node is rendered only for `tone="bad"`, expanding from the core
  edge to about 26px, opacity .8 → 0, one 1.8s cycle, infinite. Under
  `prefers-reduced-motion: reduce` it does not play; the static glow stays.

Measured (1x, real tokens plus this component's stylesheet, headless render at 140×140):

| | Centre peak channel | Rim contrast against the card | Visible glow diameter (Δ≥8 grey steps) |
| --- | --- | --- | --- |
| Dark | 207–245 / 255 | 6.54–9.20 : 1 | 30–34px (grey 18px) |
| Light | 166–220 / 255 | 4.72–5.58 : 1 | 34–38px (grey 22px) |

The 4.5:1 threshold is enforced by `cardStatusLightVisual.test.ts`, computed from the real tokens —
changing a tone colour or the mix share turns it red.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

8px diameter, with a 1px translucent ring drawn as `box-shadow` (a border would eat the 8px down to
6px under `border-box`); total footprint 10px. Glow and ripple are painted outside the box and take
no layout space.
