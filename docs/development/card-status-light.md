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

A **solid, saturated bead** (user, 2026-12-09, rejecting the previous version: "you just made the
glow bigger, it is still not bright and it looks ugly"):

- **12px core** (a one-off size-tier change that day: 8 → 12; a 22px card header has room; §5 is
  synced by the UI line).
- **Solid:** the fill is the tone itself, mixed only 15% toward the theme's strongest ink for a little
  depth — not "white centre plus coloured rim", and not washed out.
- **Sphere feel:** one small sheen at 32%/28%, fading out by 32%, so it never reaches the middle —
  the centre pixel stays the saturated tone, which is the pixel the contrast judgement uses.
- **No big haze:** a 3px soft edge (55%) plus one faint 7px rim (15%). Measured 2px outside the core
  the difference is 6 grey steps, 4px out it is ≤2; the outer light radius is about 3–4px.
- **Red ripple:** the concentric ring node is rendered only for `tone="bad"`, expanding from 12px to
  about 28px, opacity .8 → 0, one 1.8s cycle, infinite. Under `prefers-reduced-motion: reduce` it
  does not play; the static soft edge stays.

Measured (1x, real palette values and this component's stylesheet, headless render at 140×140):

| | Centre | Rim | Contrast to the card | Outer light radius |
| --- | --- | --- | --- | --- |
| Dark green | `#5cc985` | `#57be7e` | 8.59 : 1 | ~3–4px |
| Dark red | `#e56569` | `#da6064` | 5.42 : 1 | ~4px |
| Light green | `#2b6e47` | `#367551` | 5.74 : 1 | ~3–4px |
| Light red | `#ac2e34` | `#af383e` | 6.16 : 1 | ~4px |

The 4.5:1 threshold is enforced by `cardStatusLightVisual.test.ts`, computed from the real palette —
changing a tone colour or the mix share turns it red.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

**12px** diameter (before 2026-12-09 it was 8px plus a 1px ring, 10px in total). The ring is gone: a
12px solid bead is already distinguishable on both card faces. Soft edge and ripple are painted
outside the box and take no layout space.
