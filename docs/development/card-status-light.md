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

A **glowing orb**, structurally 1:1 with the user's third 2026-12-09 reference (`glow_orb.html`,
already tuned to 12.27px):

- **Ball:** two radial gradients — `ellipse 120% 110% at 34% 26%` (clear core → highlight 18% → wash
  38% → transparent 64%) over `circle at 50% 48%` (mid → body 42% → edge 78% → deep 100%).
- **No** specular block, glint or bottom caustic patch (the reference sets all three to
  `display: none`), and no rim on the ball edge.
- **Halo:** `::before` at `inset: -62%`, five fade stops (66/34/12/3/0) at 0/26/46/62/74%.
- **Breathing:** only the `::before` opacity / scale moves (0.5↔1, 1↔1.02, 3.2s alternate); the ball
  does not.
- **Red ripple:** 12 → about 18px, 1.8s, offset 0.4s from the breathing; neither plays under
  `prefers-reduced-motion`.

**Every colour comes from dedicated lamp tokens**: `platform/ui/tokens/tokens.css` carries two sets of
`--csl-tone-<tone>-*` (core / hi / wash / mid / body / edge / deep / glow, four tones × eight steps).
The dark set is the reference file's own neon values; the light set is the same hues pressed darker (a
whitened ramp on white is only about 1.4:1). The component no longer derives anything from
`--success`-style semantic colours — one source only.

Measured (1x, real palette and this stylesheet, 140×140): dark body/edge 6.6–14.2:1, light body/edge 4.6–6.6:1.
The clear core is a pale colour — high contrast on the dark card, near 1:1 on the light one, which is
inherent to the reference's own construction.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

**12px** diameter (before 2026-12-09 it was 8px plus a 1px ring, 10px in total). Outer light and
ripple are painted outside the box and take no layout space. The reference is a 184px orb: at 12px
the seven-stop ramp only has 6px of radius, and the reference's 1% (2px) bright rim becomes 8% of the
diameter — the proportions are exact, the weaker sphere feel is decided by size, not by a
copied-wrong ratio.
