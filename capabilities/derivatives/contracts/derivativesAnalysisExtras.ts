/**
 * X4 derivatives 数据侧进分析快照的三块读数（辰龙方向文档 d77c73e / 戌狗 X4，2026-12-24）。
 *
 * - `premiumIndex`：`nextFundingTime` + 预估费率（币安定义：`premium + clamp(interest - premium, ±0.05%)`）
 *   + 基差率；只作依据，不单独成闸。
 * - `liquidationBands`：**只读现有库**的清算快照档位（不现取外网），估算、非交易所强平数据；
 *   投影时复用 `clusterLiquidationBands` / `cockpitRiskReading` 口径；距现价用 B1a 标记价读口。
 * - `percentiles`：OI 4h/24h 增速分位（7 天小时序列，≥100 样本）、费率分位（近 20 天结算点，
 *   ≥40 样本）、多空比 topPositions 分位（7 天小时序列，≥120 样本）。样本不足不写分位、
 *   闸门不响、记具名缺口；分位口径单独立 metric/窗口/样本下限，不用现有 20 天日收盘分位。
 *
 * 每条读数都带四态（available / stale / empty / unavailable）与 as-of；缺则具名缺口、不补 0。
 */

export type DerivativesAnalysisFactMetrics = Readonly<{
  fundingEstimatedRatePercent: 'funding-estimated-rate-percent'
  fundingNextSettlementAt: 'funding-next-settlement-at'
  fundingBasisRatePercent: 'funding-basis-rate-percent'
  liquidationBandBelowLowUsd: 'liquidation-band-below-low-usd'
  liquidationBandBelowHighUsd: 'liquidation-band-below-high-usd'
  liquidationBandBelowNotionalUsd: 'liquidation-band-below-notional-usd'
  liquidationBandBelowDistancePct: 'liquidation-band-below-distance-pct'
  liquidationBandAboveLowUsd: 'liquidation-band-above-low-usd'
  liquidationBandAboveHighUsd: 'liquidation-band-above-high-usd'
  liquidationBandAboveNotionalUsd: 'liquidation-band-above-notional-usd'
  liquidationBandAboveDistancePct: 'liquidation-band-above-distance-pct'
  liquidationTotalNotionalUsd: 'liquidation-map-total-notional-usd'
  openInterestChange4hPct: 'open-interest-change-4h-pct'
  openInterestChange4hPercentile: 'open-interest-change-4h-percentile'
  openInterestChange24hPercentile: 'open-interest-change-24h-percentile'
  fundingRatePercentile: 'funding-rate-percentile'
  ratioTopPositionsPercentile: 'long-short-ratio-top-position-percentile'
}>

export const DERIVATIVES_ANALYSIS_FACT_METRICS: DerivativesAnalysisFactMetrics = Object.freeze({
  fundingEstimatedRatePercent: 'funding-estimated-rate-percent',
  fundingNextSettlementAt: 'funding-next-settlement-at',
  fundingBasisRatePercent: 'funding-basis-rate-percent',
  liquidationBandBelowLowUsd: 'liquidation-band-below-low-usd',
  liquidationBandBelowHighUsd: 'liquidation-band-below-high-usd',
  liquidationBandBelowNotionalUsd: 'liquidation-band-below-notional-usd',
  liquidationBandBelowDistancePct: 'liquidation-band-below-distance-pct',
  liquidationBandAboveLowUsd: 'liquidation-band-above-low-usd',
  liquidationBandAboveHighUsd: 'liquidation-band-above-high-usd',
  liquidationBandAboveNotionalUsd: 'liquidation-band-above-notional-usd',
  liquidationBandAboveDistancePct: 'liquidation-band-above-distance-pct',
  liquidationTotalNotionalUsd: 'liquidation-map-total-notional-usd',
  openInterestChange4hPct: 'open-interest-change-4h-pct',
  openInterestChange4hPercentile: 'open-interest-change-4h-percentile',
  openInterestChange24hPercentile: 'open-interest-change-24h-percentile',
  fundingRatePercentile: 'funding-rate-percentile',
  ratioTopPositionsPercentile: 'long-short-ratio-top-position-percentile'
})

export const DERIVATIVES_ANALYSIS_FACT_METRIC_LIST: readonly string[] = Object.freeze(
  Object.values(DERIVATIVES_ANALYSIS_FACT_METRICS)
)

/** 分位口径：每条 metric 自己的窗口与样本下限（单独立，不与现有 20 天日收盘分位共用）。 */
export const DERIVATIVES_PERCENTILE_POLICY = Object.freeze({
  openInterest: Object.freeze({
    windowMs: 7 * 24 * 60 * 60 * 1_000,
    minimumSamples: 100,
    barMs: 60 * 60 * 1_000,
    change4hMs: 4 * 60 * 60 * 1_000,
    change24hMs: 24 * 60 * 60 * 1_000
  }),
  funding: Object.freeze({ windowMs: 20 * 24 * 60 * 60 * 1_000, minimumSamples: 40 }),
  ratio: Object.freeze({ windowMs: 7 * 24 * 60 * 60 * 1_000, minimumSamples: 120 }),
  /** 清算快照（4 小时采集 + 1 小时桶容差）：超过即 stale，不写强平带事实。 */
  liquidationFreshnessMs: 5 * 60 * 60 * 1_000,
  /** premiumIndex 现价/预估费率的新鲜窗：源时间超过即 stale。 */
  premiumIndexFreshnessMs: 60 * 1_000
})

/** 一条资产读数的四态：读到了 / 过期 / 确实没有 / 读不到。 */
export type DerivativesAnalysisAssetReading<T> =
  | Readonly<{ state: 'available'; observedAt: string; value: T }>
  | Readonly<{ state: 'stale'; observedAt: string }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; failureCode?: string }>

export type DerivativesAnalysisBlockState = 'available' | 'empty' | 'unavailable' | 'stale'

export type DerivativesAnalysisBlock<T> = Readonly<{
  state: DerivativesAnalysisBlockState
  btc?: DerivativesAnalysisAssetReading<T>
  eth?: DerivativesAnalysisAssetReading<T>
}>

export type PremiumIndexValues = Readonly<{
  /** 下一次结算时刻（UTC ISO）；源缺就 null，不拿分析时刻顶。 */
  nextFundingTime: string | null
  /** 预估费率（%/8h）；算不出就 null。 */
  estimatedFundingRatePercent: number | null
  /** 基差率（%/8h）；读不到就 null。 */
  basisRatePercent: number | null
}>

export type LiquidationBandsValues = Readonly<{
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[]
  /** 当轮清算档合计（美元）。 */
  totalNotionalUsd: number
  /** B1a 标记价读口拿到的现价；没有就不写距离（不拿快照里的 last_price 顶）。 */
  markPrice?: number
}>

export type DerivativesPercentileGap =
  | 'open-interest-series'
  | 'open-interest-change-4h'
  | 'open-interest-change-24h'
  | 'funding-series'
  | 'funding-rate'
  | 'ratio-series'
  | 'long-short-ratio-top-position'

export type PercentileValues = Readonly<{
  openInterestChange4hPct?: number
  openInterestChange4hPercentile?: number
  openInterestChange24hPercentile?: number
  fundingRatePercentile?: number
  ratioTopPositionsPercentile?: number
  /** 样本不足 / 序列读不到时的具名缺口（每条 metric 独立，不合并成一句）。 */
  gaps: readonly DerivativesPercentileGap[]
}>

export type DerivativesAnalysisExtras = Readonly<{
  asOf: string
  premiumIndex: DerivativesAnalysisBlock<PremiumIndexValues>
  liquidationBands: DerivativesAnalysisBlock<LiquidationBandsValues>
  percentiles: DerivativesAnalysisBlock<PercentileValues>
}>

/** 历史样本中 ≤ 当前值的比例（0–100，中间并列取一半）；空样本返回 undefined，不编分位。 */
export function percentileRank(samples: readonly number[], current: number): number | undefined {
  if (!Number.isFinite(current)) return undefined
  const valid = samples.filter((sample) => Number.isFinite(sample))
  if (valid.length === 0) return undefined
  let below = 0
  let equal = 0
  for (const sample of valid) {
    if (sample < current) below += 1
    else if (sample === current) equal += 1
  }
  return ((below + equal * 0.5) / valid.length) * 100
}

/** 增速（%）：前值必须为正；前值非法返回 undefined（不写 0 顶替）。 */
export function growthPercent(previous: number, current: number): number | undefined {
  if (!Number.isFinite(previous) || !(previous > 0) || !Number.isFinite(current)) return undefined
  return ((current - previous) / previous) * 100
}

/** 聚合四态：任一资产读到 → available；否则任一 stale → stale；否则任一 empty → empty；否则 unavailable。 */
export function aggregateBlockState(readings: readonly (DerivativesAnalysisAssetReading<unknown> | undefined)[]): DerivativesAnalysisBlockState {
  const states = readings.flatMap((reading) => (reading === undefined ? [] : [reading.state]))
  if (states.includes('available')) return 'available'
  if (states.includes('stale')) return 'stale'
  if (states.includes('empty')) return 'empty'
  return 'unavailable'
}
