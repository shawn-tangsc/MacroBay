[English](./vector-avatar.md) | [中文](./vector-avatar.zh-CN.md) | [← Docs](../README.md)

# Vector avatars

A shape drawn as inline SVG renders `VectorAvatar` from `@platform/ui/components/vector-avatar`.
The component knows **geometry**, never a character: any shape object works.

| Prop | Type | Why |
| --- | --- | --- |
| `shape` | `{ body, shade?, light?, paints?, eyes, dots? }` | The geometry. Change it and you change the figure — no component change. |
| `ink` | `string` | A **token name** (`accent`, `text`, `muted`…), rendered as `color: var(--<ink>)`. Not a hex value. |
| `size` | `22 \| 48 \| 96` | Closed set: card badge / folded avatar / detail. |
| `motion` | `'idle' \| 'hover' \| 'fresh' \| 'working'`, default `idle` | Which animation runs. The component never decides when a state applies. |
| `ariaLabelKey` | `string`, required | The accessible name — an avatar is not decoration. |
| `resolveText` | `(key: string) => string` | The caller's copy resolver. |
| `className` | `string`, optional | Merged onto the root. |

## What it does

- Paints every visible path with `currentColor`; shade and light layers use the same colour at lower
  opacity (multiply / screen), never a second colour.
- **Cuts the eyes out with a `mask`** (white plate, black holes). They are holes, not black dots: a dot
  disappears on a dark background, a hole lets the surface through.
- One `mask` id per instance, so two avatars in one page never share a hole set.

## Swapping a figure and swapping a colour

`shape` and `ink` are independent: the same figure can be drawn in any token's colour, and any shape
object can take the same four motion tiers. The product's bitmap upload path runs alongside this and
does not conflict.

## The twelve shapes are still being revised

The shipped set is recognisable at 48px and above, but **at 22px they are hard to tell apart** — the
shape data is under revision. Replacing a shape does not change this interface: it is a data edit in
the product's shape table.
