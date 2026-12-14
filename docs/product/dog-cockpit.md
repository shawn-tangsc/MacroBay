[English](./dog-cockpit.md) | [中文](./dog-cockpit.zh-CN.md) | [← Docs home](../README.md)

# The Dog's perp cockpit

This is **Dog · perp desk**. It answers three questions — where the money is moving, where it would break, and how
much is left — all around perpetual positioning and funding. It gives no levels and no trade calls.

![The Dog's perp cockpit: three gauges, the liquidation map, the liquidation heatmap, liquidation history and a live feed, notional positioning and funding, the long/short ratio, and the volume-dense band with large positions](../assets/screenshots/dog-cockpit-zh.jpg)

*The screenshot shows the Chinese interface; the layout is the same in either language.*

The header carries the observation time (`2026-12-15 03:30 GMT+8`) and the size of the sample: **25 events in the
past 24 hours, largest single $2.9M**; BTC and ETH switch at the top right.

## Three gauges, three questions

- **Where the money is going**: `-0.89%` — is positioning building or unwinding, one number.
- **Where it would break**: `-0.20% / +0.29%` on a ±2% scale — how far down gets liquidated, how far up does.
- **How much is left**: `$4.94B` — the notional still standing in this window.

## The liquidation map: minefields on both sides

- The largest liquidation zone below and above, each with its level and percentage (in that shot,
  `35.7M · 46,105 · −1.32%` and `55.6M · 48,755 · +4.35%`).
- Bars are liquidation value per level; the line is the cumulative total.
- The chart states two things plainly: **each level carries one total, leverage buckets are not stacked**, and
  **estimate — not exchange liquidation data**. This is a modelled liquidation layer, not a forced-liquidation
  list from an exchange.

## The liquidation heatmap

Level against time, shaded: brighter means more pending liquidation at that level in that hour; an empty cell
means none. Labelled the same way — **estimate, not exchange liquidation data**.

## Liquidation history and the live feed

- **History** is bucketed, with the largest bucket, the bucket count and the window
  (`max $41.7M per bucket · 46 buckets`, from `2026-12-13 04:00` to `2026-12-15 01:00`, GMT+8).
- **The live feed** is the latest 100 events, **one exchange's sample**, each with size, price and venue.

## Notional positioning and funding

BTC and ETH each get a block: the funding sign plus one line (longs pay / shorts pay), the notional, and the 1h and
24h change; two curves to the right draw notional and funding, switchable between 7 days and 24 hours. The line
under them is the liquidation verdict for that day — on that day "no hits in the past 24 hours", and a miss is
reported as a miss.

## The long/short ratio

Seven days, one point per hour, three lines: top-trader position ratio, top-trader account ratio, and the
all-market account ratio. They sit together so you can see that **what large accounts do** and **what the whole
market does** are not the same thing.

## Volume-dense band and large positions

Both blocks cover **only the Hyperliquid on-chain sample, not the whole market** — that is what the chart says,
and the tables follow the same scope.

## Basis and sources

The footer names the inputs: **Binance USDT-M market data / 0xRouter**, with estimates labelled inside each chart.
The sentence that matters most: **the volume-dense band and the liquidation layer are model estimates, not
exchange forced-liquidation data** — carry that with you when you read this screen.

The role itself (reading perpetual open interest and funding: is leverage building or unwinding, and who pays) is
described in [How the agents work together](./agent-team.md); how a job is handed between roles is in
[Multi-agent chat](./multi-agent-chat.md).
