import type { CryptoSpotPriceBasis, PriceBasis, PriceFailureReason } from '@capabilities/shared-contracts'

/**
 * 价格基（同源价）序列 / UTC 日线 / σ 的读口契约（酉鸡新档，2026-12-26）。
 *
 * 价格基按共享币种配置（`event-trade` 的 `priceBasisFor`，缺省现货）。本组读口只认现货基：
 * 现货序列读 `api.binance.com/api/v3/klines`（`binance-spot-market`，与 `readCryptoSpotPriceAt`
 * 同源）；永续基要的是永续标记价序列，归戌狗，本包不拿 fapi 合约价冒充，返回
 * `price-basis-unsupported`。
 */
export const PRICE_BASIS_SIGMA_POLICY = Object.freeze({
  /** 20 个 UTC 自然日简单日收益的样本标准差（n−1，分母 19）。 */
  method: 'utc-day-close-returns-20d-v1' as const,
  /** 需要 21 根 UTC 日收盘（21 根收盘 → 20 个日收益）。 */
  days: 21,
  returns: 20
})

export type PriceBasisRange = '24h' | '7d'
export type PriceBasisInstrument = 'btc' | 'eth' | 'sol'

export const PRICE_SERIES_WINDOW_POLICY = Object.freeze({
  '24h': Object.freeze({ intervalMs: 5 * 60_000, points: 289 }),
  '7d': Object.freeze({ intervalMs: 60 * 60_000, points: 169 })
} as const)

/** 现货序列读不出来的原因：复用共享价格失败闭集，外加两条本读口自己的具名原因。 */
export type PriceBasisReadFailureReason =
  | PriceFailureReason
  | 'price-basis-unsupported'
  | 'insufficient-utc-day-closes'
  | 'series-window-too-wide'

export type PriceBasisReadInput = Readonly<{
  instrument: PriceBasisInstrument
  /** 不传按共享币种配置的缺省现货（`binance-spot-market`，BTCUSDT/ETHUSDT/SOLUSDT）。 */
  priceBasis?: PriceBasis
  asOf: string
}>

export type CryptoSpotSeriesInterval = '5m' | '1h' | '1d'

export type CryptoSpotSeriesBar = Readonly<{
  openMs: number
  closeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  sourceId: 'binance-spot-market'
}>

export type PriceBasisSeriesInput = Readonly<{
  instrument: PriceBasisInstrument
  /** 不传按共享币种配置的缺省现货。 */
  priceBasis?: PriceBasis
  range: PriceBasisRange
  asOf: string
}>

export type PriceSeriesPoint = Readonly<{
  /** 这一根 K 的收线时刻（UTC，规范 ISO）。 */
  at: string
  close: number
  high: number
  low: number
  /** 基础币成交量（原主 K 线 volume，不做报价额换算）。 */
  volume: number | null
}>

export type PriceWindowExtremes = Readonly<{
  high: number
  low: number
  /** 窗口起点那一根的收盘（与收益曲线的零点是同一根）。 */
  anchor: number
  /** 最高 / 最低价所在那一根的收线时刻（小时线的粒度就是该小时末）。 */
  highAt: string
  lowAt: string
}>

export type PriceSeriesCoverage = Readonly<{
  count: number
  expectedCount: number
  complete: boolean
}>

export type PriceSeriesReading = Readonly<{
  ok: true
  instrument: PriceBasisInstrument
  priceBasis: CryptoSpotPriceBasis
  range: PriceBasisRange
  asOf: string
  analysisEnd: string
  windowStart: string
  points: readonly PriceSeriesPoint[]
  extremes: PriceWindowExtremes | null
  coverage: PriceSeriesCoverage
}> | Readonly<{
  ok: false
  instrument: PriceBasisInstrument
  range: PriceBasisRange
  asOf: string
  reason: PriceBasisReadFailureReason
}>

/** 与酉鸡 `RecordRevision.sigma20d` 同一形状（代码冻结、酉鸡只存不重算）。`value` 单位是百分点（%），与 `returnPercent` 同口径。 */
export type UtcDayCloseSigmaReading = Readonly<{
  value: number | null
  sampleCount: number
  method: 'utc-day-close-returns-20d-v1'
  fromDay: string
  toDay: string
  resolution: '5m' | '1h' | 'mixed' | null
  missingReason?: PriceBasisReadFailureReason
}>

export type PriceBasisVolumeSummary = Readonly<{
  /** 窗口内基础币成交量合计（窗口完整才是完整窗口的量）。 */
  base: number
  observedAt: string
  complete: boolean
}>

export type PriceBasisSnapshotReading = Readonly<{
  ok: true
  instrument: PriceBasisInstrument
  priceBasis: CryptoSpotPriceBasis
  asOf: string
  series: Readonly<Record<PriceBasisRange, PriceSeriesReading>>
  sigma20d: UtcDayCloseSigmaReading
  volume: Readonly<Record<PriceBasisRange, PriceBasisVolumeSummary | null>>
}> | Readonly<{
  ok: false
  instrument: PriceBasisInstrument
  reason: PriceBasisReadFailureReason
}>

export type MacroMarketSeriesPoint = Readonly<{ at: string; value: number }>

/** 宏观行情序列（美元真值/合成、黄金）的只读口；DXY 真值另有 event-trade `queryDxyHistory`。 */
export type MacroMarketSeriesReading = Readonly<{
  ok: true
  seriesId: string
  synthetic: boolean
  points: readonly MacroMarketSeriesPoint[]
}> | Readonly<{
  ok: false
  seriesId: string
  reason: 'not-wired' | 'instrument-unsupported' | 'storage-unavailable' | 'invalid-range'
}>
