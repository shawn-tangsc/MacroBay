import type { AgentFact } from '@platform/ai/analysis-run'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import { fact } from '@capabilities/shared-contracts'

import { clusterLiquidationBands, type CockpitLiquidationBand } from '../contracts/cockpitRisk'
import {
  DERIVATIVES_ANALYSIS_FACT_METRICS as METRIC,
  type DerivativesAnalysisAssetReading,
  type DerivativesAnalysisExtras,
  type DerivativesPercentileGap,
  type LiquidationBandsValues,
  type PercentileValues,
  type PremiumIndexValues
} from '../contracts/derivativesAnalysisExtras'
import { footprintDensityPolicy } from '../contracts/footprintDensity'
import { liquidationMapReferencePolicy } from '../contracts/liquidationMapReference'
import { longShortRatioPolicy } from '../contracts/longShortRatio'

/**
 * X4 derivatives 三块读数 → 分析事实与具名缺口（2026-12-24）。
 *
 * 纪律：
 * - 每条事实带 as-of、来源与 observedAt；缺就记具名缺口，不补 0、不拿旧值顶。
 * - 强平带是**估算**（`liquidationMapReferencePolicy.estimated`）：只要写了强平带事实，必带
 *   `derivatives-liquidation-bands-estimated` caveat；距现价用 B1a 标记价，没有就不写距离。
 * - 分位样本不足：不写该条分位事实，记对应 metric 的具名缺口（闸门侧据此不响）。
 */
const SOURCE_BINANCE = 'binance-futures-positioning'

export function projectDerivativesAnalysisExtras(input: Readonly<{
  extras: DerivativesAnalysisExtras | undefined
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
}>): void {
  const { extras, asOf, facts, caveats } = input
  if (extras === undefined) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
    return
  }
  for (const [asset, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
    projectPremiumIndex(extras.premiumIndex[asset], asset, subject, asOf, facts, caveats)
    projectLiquidationBands(extras.liquidationBands[asset], asset, subject, asOf, facts, caveats)
    projectPercentiles(extras.percentiles[asset], subject, asOf, facts, caveats)
  }
}

function pushFact(
  facts: AgentFact[], subject: string, metric: string, value: number | string,
  unit: string | null, sourceId: string, observedAt: string, asOf: string
): void {
  facts.push(fact('funding', subject, metric, value, unit, sourceId, observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
}

function projectPremiumIndex(
  reading: DerivativesAnalysisAssetReading<PremiumIndexValues> | undefined,
  _asset: 'btc' | 'eth', subject: string, asOf: string, facts: AgentFact[], caveats: Set<string>
): void {
  if (reading === undefined) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPremiumIndexUnavailable)
    return
  }
  if (reading.state === 'stale') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPremiumIndexStale)
    return
  }
  if (reading.state === 'empty') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPremiumIndexEmpty)
    return
  }
  if (reading.state !== 'available') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPremiumIndexUnavailable)
    return
  }
  const value = reading.value
  if (value.nextFundingTime !== null) {
    pushFact(facts, subject, METRIC.fundingNextSettlementAt, value.nextFundingTime, 'UTC', SOURCE_BINANCE, reading.observedAt, asOf)
  }
  if (value.estimatedFundingRatePercent !== null) {
    pushFact(facts, subject, METRIC.fundingEstimatedRatePercent, value.estimatedFundingRatePercent, 'percent', SOURCE_BINANCE, reading.observedAt, asOf)
  }
  if (value.basisRatePercent !== null) {
    pushFact(facts, subject, METRIC.fundingBasisRatePercent, value.basisRatePercent, 'percent', SOURCE_BINANCE, reading.observedAt, asOf)
  }
}

function projectLiquidationBands(
  reading: DerivativesAnalysisAssetReading<LiquidationBandsValues> | undefined,
  asset: 'btc' | 'eth', subject: string, asOf: string, facts: AgentFact[], caveats: Set<string>
): void {
  if (reading === undefined) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsUnavailable)
    return
  }
  if (reading.state === 'stale') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsStale)
    return
  }
  if (reading.state === 'empty') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsEmpty)
    return
  }
  if (reading.state !== 'available') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsUnavailable)
    return
  }
  const value = reading.value
  if (liquidationMapReferencePolicy.estimated) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsEstimated)
  }
  const sourceId = liquidationMapReferencePolicy.sourceId
  pushFact(facts, subject, METRIC.liquidationTotalNotionalUsd, value.totalNotionalUsd, 'USD', sourceId, reading.observedAt, asOf)
  const markPrice = value.markPrice
  const bandWidth = footprintDensityPolicy.bandWidth[asset]
  const bands = clusterLiquidationBands(value.levels, bandWidth, bandWidth * 5)
  // 没有 B1a 标记价时仍能给出「有哪些带、带厚多少」，只是不出「距现价」与上下之分：
  // 不拿快照里的 last_price 顶。此时按价格位置无法挑最近带，只写总合计 + 具名缺口。
  if (markPrice === undefined) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesLiquidationBandsMarkPriceUnavailable)
    return
  }
  /**
   * 现价落在某条带内时，这条带不能因为「既不在下方也不在上方」被丢掉再跳到远带。
   * 多条带重叠且都含现价时取带厚最大的那条；距离记到该带近侧边（min(现价−low, high−现价)）。
   * 带内取整段 0 会让「距带 ≤0.05%」的必达档在厚带里连续成立（回放 39 条/天、最长 7.25 小时），
   * 取到近侧边则仍能命中这条带，同时必达只在贴近带边时触发。
   */
  const containing = bands
    .filter((band) => band.lowPrice <= markPrice && markPrice <= band.highPrice)
    .reduce<CockpitLiquidationBand | undefined>(
      (best, band) => best === undefined || band.notionalUsd > best.notionalUsd ? band : best,
      undefined
    )
  const below = containing ?? bands.filter((band) => band.highPrice <= markPrice).at(-1)
  const above = containing ?? bands.find((band) => band.lowPrice >= markPrice)
  const edgeDistanceOf = (band: CockpitLiquidationBand): number => {
    if (containing !== undefined && band === containing) {
      return (Math.min(markPrice - band.lowPrice, band.highPrice - markPrice) / markPrice) * 100
    }
    return Math.abs(markPrice - band.highPrice) / markPrice * 100
  }
  if (below !== undefined) {
    pushFact(facts, subject, METRIC.liquidationBandBelowLowUsd, below.lowPrice, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandBelowHighUsd, below.highPrice, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandBelowNotionalUsd, below.notionalUsd, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandBelowDistancePct, edgeDistanceOf(below), 'percent', sourceId, reading.observedAt, asOf)
  }
  if (above !== undefined) {
    pushFact(facts, subject, METRIC.liquidationBandAboveLowUsd, above.lowPrice, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandAboveHighUsd, above.highPrice, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandAboveNotionalUsd, above.notionalUsd, 'USD', sourceId, reading.observedAt, asOf)
    pushFact(facts, subject, METRIC.liquidationBandAboveDistancePct,
      containing !== undefined ? edgeDistanceOf(above) : ((above.lowPrice - markPrice) / markPrice) * 100,
      'percent', sourceId, reading.observedAt, asOf)
  }
}

function caveatOfPercentileGap(gap: DerivativesPercentileGap): string {
  switch (gap) {
    case 'open-interest-series':
    case 'open-interest-change-4h':
    case 'open-interest-change-24h':
      return MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPercentileOiInsufficientSamples
    case 'funding-series':
    case 'funding-rate':
      return MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPercentileFundingInsufficientSamples
    case 'ratio-series':
    case 'long-short-ratio-top-position':
      return MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPercentileRatioInsufficientSamples
  }
}

function projectPercentiles(
  reading: DerivativesAnalysisAssetReading<PercentileValues> | undefined,
  subject: string, asOf: string, facts: AgentFact[], caveats: Set<string>
): void {
  if (reading === undefined || reading.state === 'empty' || reading.state === 'unavailable') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.derivativesPercentilesUnavailable)
    return
  }
  if (reading.state !== 'available') return
  const value = reading.value
  const observedAt = reading.observedAt
  if (value.openInterestChange4hPct !== undefined) {
    pushFact(facts, subject, METRIC.openInterestChange4hPct, value.openInterestChange4hPct, 'percent', SOURCE_BINANCE, observedAt, asOf)
  }
  if (value.openInterestChange4hPercentile !== undefined) {
    pushFact(facts, subject, METRIC.openInterestChange4hPercentile, value.openInterestChange4hPercentile, 'percent', SOURCE_BINANCE, observedAt, asOf)
  }
  if (value.openInterestChange24hPercentile !== undefined) {
    pushFact(facts, subject, METRIC.openInterestChange24hPercentile, value.openInterestChange24hPercentile, 'percent', SOURCE_BINANCE, observedAt, asOf)
  }
  if (value.fundingRatePercentile !== undefined) {
    pushFact(facts, subject, METRIC.fundingRatePercentile, value.fundingRatePercentile, 'percent', SOURCE_BINANCE, observedAt, asOf)
  }
  if (value.ratioTopPositionsPercentile !== undefined) {
    pushFact(facts, subject, METRIC.ratioTopPositionsPercentile, value.ratioTopPositionsPercentile, 'percent', longShortRatioPolicy.sourceId, observedAt, asOf)
  }
  for (const gap of value.gaps) caveats.add(caveatOfPercentileGap(gap))
}
