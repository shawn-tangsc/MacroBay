[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← Docs](../README.md)

# Card status light

The 8px light at the end of a card's title row renders `CardStatusLight` from
`@platform/ui/components/card-status-light`. Cards do not draw it themselves.

It is **not** `StatusPill`: a pill is a line of status text with a dot; this is one small light in a
card header, with no text and no line of its own.

## API

| Prop | Type | Why |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | The card's **current** state: normal / stale-or-degraded / read failed / not connected. A fifth value does not compile. |
| `ariaLabelKey` | `string`, required | The state word, as a key. It is the light's accessible name — colour is the second signal, never the only one. |
| `resolveText` | `(key: string) => string` | The caller's copy resolver, exactly like `StatusPill` and `IconButton`. |

The one-line explanation shown on hover and on focus comes from the component's own table
(`ui.cardStatus.hint.*`, both languages) — the caller's keys only supply the state word.

## What the component does not do

- **No layout.** It renders an `inline-flex; flex: none` box; the call site places it at the end of
  the card-name row (name → ⓘ 4px → light 6px).
- **No state.** `tone` is computed by the caller from the card's real state; the component never
  reads data and never remembers a previous tone.

## Class names

`card-status-light*` belongs to this component and is declared only in `cardStatusLight.css`.

## Dimensions

8px diameter, with a 1px translucent ring drawn as `box-shadow` (a border would eat the 8px down to
6px under `border-box`); total footprint 10px.
