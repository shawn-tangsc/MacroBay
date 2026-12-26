import type { PriceSeriesCoverage, PriceSeriesPoint, PriceWindowExtremes } from './priceBasisSeriesContracts'

/**
 * 纳指（NDX / QQQ）价格级序列读口契约（酉鸡跨资产走势，2026-12-26）。
 *
 * 数据来自本能力已采集的跨资产 store（`cross_asset_bar_versions` / `cross_asset_bar_current`）：
 * 代币化代理 `QQQUSDT`（Binance fapi，24/7）与真指数 `USTEC`（`realmarketapi-market`，休市无新 bar）。
 * 行选择照跨资产快照的历史口径：`proxy` 有已落库 bar 就用它，否则 `real`；**代理必须标 `proxy: true`**，
 * 绝不把代币化永续说成标准指数。不新采集、不新源、不补点。
 */
export type IndexPriceSeriesRange = '24h' | '7d'

export type IndexPriceSeriesInput = Readonly<{
  range: IndexPriceSeriesRange
  asOf: string
}>

export type IndexPriceSeriesSource = Readonly<{
  indexSource: 'real' | 'proxy'
  /** 代币化代理（QQQUSDT）为 true；真指数（USTEC）为 false。 */
  proxy: boolean
  symbol: 'USTEC' | 'QQQUSDT'
  sourceId: 'realmarketapi-market' | 'binance-futures-positioning'
}>

export type IndexPriceSeriesFailureReason =
  | 'not-wired'
  | 'storage-unavailable'
  | 'instrument-unsupported'
  | 'index-level-series-unavailable'
  | 'no-bar-at-or-before'

export type IndexPriceSeriesReading =
  | Readonly<{
    ok: true
    instrument: 'index'
    range: IndexPriceSeriesRange
    asOf: string
    analysisEnd: string
    windowStart: string
    points: readonly PriceSeriesPoint[]
    extremes: PriceWindowExtremes | null
    coverage: PriceSeriesCoverage
  } & IndexPriceSeriesSource>
  | Readonly<{
    ok: false
    instrument: 'index'
    range: IndexPriceSeriesRange
    asOf: string
    reason: IndexPriceSeriesFailureReason
  }>
