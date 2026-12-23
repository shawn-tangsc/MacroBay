/**
 * 戌狗先行触发与日常读数的纯规则求值（2026-12-24 X5/X6）。
 *
 * 输入是这份运行自己的读数状态（`PositioningGateState`），规则数值全部来自
 * `positioningGates.ts`（唯一来源）。输出：
 * - 先行触发的命中（crowd-buildup / liq-band-near / funding-pre-settlement /
 *   short-covering / new-long / new-short / divergence），带 medium/high 档、桶与输入；
 * - 判不了 / 样本不足的具名缺口（不响、不推、不补 0）；
 * - 日常状态读数与跨档判据（象限 / 费率换档 / 强平距离跨线 / OI 分位跨 90-10 / 多空比跨 90-10）。
 *
 * 不读库、不调模型、不做词表 / 正则拦截。
 */
import { fundingSignFlipPolicy } from '../contracts/fundingSignFlip'
import { positioningPolicy } from '../contracts/openInterestPositioning'
import { resolvePositionState, type PositioningPositionStateReading } from './positioningJudgement'
import { positioningGatePolicy, type PositioningGateTriggerId } from './positioningGates'

export type PositioningGateAsset = 'BTC' | 'ETH'
export const positioningGateAssets: readonly PositioningGateAsset[] = Object.freeze(['BTC', 'ETH'])

export type PositioningGateAssetState = Readonly<{
  openInterestChange24hPct?: number
  openInterestChange15mPct?: number
  openInterestChange4hPct?: number
  openInterestChange4hPercentile?: number
  openInterestChange24hPercentile?: number
  priceReturn24hPct?: number
  priceReturn4hPct?: number
  priceReturn15mPct?: number
  fundingRatePct?: number
  fundingPreviousRatePct?: number
  fundingRatePercentile?: number
  fundingEstimatedRatePct?: number
  fundingNextSettlementAt?: string
  ratioTopPositions?: number
  ratioTopPositionsPrevious?: number
  ratioTopPositionsPercentile?: number
  ratioAllAccounts?: number
  ratioAllAccountsPrevious?: number
  liquidationBandBelowDistancePct?: number
  liquidationBandBelowNotionalUsd?: number
  liquidationBandAboveDistancePct?: number
  liquidationBandAboveNotionalUsd?: number
  liquidationTotalNotionalUsd?: number
}>

export type PositioningGateState = Readonly<{
  asOf: string
  assets: Readonly<Record<PositioningGateAsset, PositioningGateAssetState>>
}>

export type PositioningTriggerGapReason =
  | 'missing-reading'
  | 'insufficient-samples'
  | 'outside-window'
  | 'not-applicable'

export type PositioningTriggerGap = Readonly<{
  triggerType: PositioningGateTriggerId
  asset: PositioningGateAsset
  reason: PositioningTriggerGapReason
  readingKeys: readonly string[]
}>

export type PositioningTriggerHit = Readonly<{
  triggerType: PositioningGateTriggerId
  asset: PositioningGateAsset
  strength: 'medium' | 'high'
  /** 这条信号描述的时刻（桶边界 / 结算时刻 / 读数时刻）。 */
  observedAt: string
  bucketMs: number
  moduleId: 'open-interest' | 'funding-rate'
  /** 额外方向（只用于句子与复盘）：多 / 空 / 上带 / 下带。 */
  side?: 'long' | 'short' | 'above' | 'below'
  values: Readonly<Record<string, number>>
}>

const MINUTE_MS = 60 * 1_000
const HOUR_MS = 60 * MINUTE_MS
const quadrantBucketMs = positioningGatePolicy.windows.quadrantBucketMs
const divergenceBucketMs = positioningGatePolicy.windows.divergenceBucketMs
const signalBucketMs = positioningGatePolicy.windows.signalBucketMs

function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function floorTo(ms: number, bucketMs: number): string {
  return new Date(Math.floor(ms / bucketMs) * bucketMs).toISOString()
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function signOf(value: number): 1 | -1 | 0 {
  return value > 0 ? 1 : value < 0 ? -1 : 0
}

function pushGap(
  gaps: PositioningTriggerGap[],
  triggerType: PositioningGateTriggerId,
  asset: PositioningGateAsset,
  reason: PositioningTriggerGapReason,
  readingKeys: readonly string[]
): void {
  gaps.push(Object.freeze({ triggerType, asset, reason, readingKeys: Object.freeze([...readingKeys]) }))
}

/**
 * 穷举这次读数下命中的先行触发。同一个触发对同一资产至多一条；
 * 缺读数和样本不足进 `gaps`（调用方记具名缺口、不响）。
 */
export function evaluateLeadingTriggers(state: PositioningGateState): Readonly<{
  hits: readonly PositioningTriggerHit[]
  gaps: readonly PositioningTriggerGap[]
}> {
  const hits: PositioningTriggerHit[] = []
  const gaps: PositioningTriggerGap[] = []
  const asOfMs = Date.parse(state.asOf)
  if (!Number.isFinite(asOfMs)) {
    return Object.freeze({ hits: Object.freeze([]), gaps: Object.freeze([]) })
  }
  const bucket15m = floorTo(asOfMs, signalBucketMs)
  const bucket1h = floorTo(asOfMs, divergenceBucketMs)
  const bucket4h = floorTo(asOfMs, quadrantBucketMs)

  for (const asset of positioningGateAssets) {
    const reading = state.assets[asset]
    evaluateCrowdBuildup(reading, asset, bucket4h, hits, gaps)
    evaluateLiquidationBand(reading, asset, bucket15m, hits, gaps)
    evaluateFundingPreSettlement(reading, asset, asOfMs, hits, gaps)
    evaluateQuadrant(reading, asset, bucket4h, hits, gaps)
    evaluateDivergence(reading, asset, bucket1h, hits, gaps)
  }
  return Object.freeze({
    hits: Object.freeze(hits),
    gaps: Object.freeze(gaps)
  })
}

function evaluateCrowdBuildup(
  reading: PositioningGateAssetState,
  asset: PositioningGateAsset,
  observedAt: string,
  hits: PositioningTriggerHit[],
  gaps: PositioningTriggerGap[]
): void {
  const triggerType: PositioningGateTriggerId = 'crowd-buildup'
  const oiChange = finite(reading.openInterestChange4hPct)
  const oiPercentile = finite(reading.openInterestChange4hPercentile)
  const funding = finite(reading.fundingRatePct)
  const fundingPercentile = finite(reading.fundingRatePercentile)
  const ratio = finite(reading.ratioTopPositions)
  const ratioPercentile = finite(reading.ratioTopPositionsPercentile)
  const missing: string[] = []
  if (oiChange === undefined) missing.push('open-interest-change-4h-pct')
  if (funding === undefined) missing.push('funding-rate-percent')
  if (ratio === undefined) missing.push('long-short-ratio-top-position')
  if (missing.length > 0) {
    pushGap(gaps, triggerType, asset, 'missing-reading', missing)
    return
  }
  const insufficient: string[] = []
  if (oiPercentile === undefined) insufficient.push('open-interest-change-4h-percentile')
  if (fundingPercentile === undefined) insufficient.push('funding-rate-percentile')
  if (ratioPercentile === undefined) insufficient.push('long-short-ratio-top-position-percentile')
  if (insufficient.length > 0) {
    pushGap(gaps, triggerType, asset, 'insufficient-samples', insufficient)
    return
  }
  const policy = positioningGatePolicy
  const sign = signOf(funding!)
  if (sign === 0 || Math.abs(funding!) <= policy.funding.neutralBandPct) return
  if (oiPercentile! < policy.crowdBuildup.openInterestGrowthQuantile) return

  const side: 'long' | 'short' = sign > 0 ? 'long' : 'short'
  const fundingHigh = sign > 0
    ? fundingPercentile! >= policy.crowdBuildup.fundingQuantile
    : fundingPercentile! <= 100 - policy.crowdBuildup.fundingQuantile
  if (!fundingHigh) return
  const ratioExtreme = sign > 0
    ? ratioPercentile! >= policy.crowdBuildup.longShortRatioHighQuantile
    : ratioPercentile! <= policy.crowdBuildup.longShortRatioLowQuantile && ratio! < policy.crowdBuildup.longShortRatioShortBelow
  if (!ratioExtreme) return

  const fundingExtreme = sign > 0
    ? Math.abs(funding!) >= policy.funding.crowdedPct || fundingPercentile! >= policy.crowdBuildup.fundingExtremeQuantile
    : Math.abs(funding!) >= policy.funding.crowdedPct || fundingPercentile! <= 100 - policy.crowdBuildup.fundingExtremeQuantile
  const strength = fundingExtreme && oiPercentile! >= policy.crowdBuildup.openInterestGrowthExtremeQuantile ? 'high' : 'medium'
  hits.push(Object.freeze({
    triggerType, asset, strength, observedAt, bucketMs: quadrantBucketMs,
    moduleId: 'open-interest', side,
    values: Object.freeze({
      openInterestChange4hPct: round2(oiChange!),
      openInterestChange4hPercentile: round2(oiPercentile!),
      fundingRatePct: funding!,
      fundingRatePercentile: round2(fundingPercentile!),
      longShortRatioTopPosition: ratio!,
      longShortRatioTopPositionPercentile: round2(ratioPercentile!),
      crowdedSide: sign
    })
  }))
}

function evaluateLiquidationBand(
  reading: PositioningGateAssetState,
  asset: PositioningGateAsset,
  observedAt: string,
  hits: PositioningTriggerHit[],
  gaps: PositioningTriggerGap[]
): void {
  const triggerType: PositioningGateTriggerId = 'liq-band-near'
  const total = finite(reading.liquidationTotalNotionalUsd)
  const belowDistance = finite(reading.liquidationBandBelowDistancePct)
  const aboveDistance = finite(reading.liquidationBandAboveDistancePct)
  const belowNotional = finite(reading.liquidationBandBelowNotionalUsd)
  const aboveNotional = finite(reading.liquidationBandAboveNotionalUsd)
  if (total === undefined || !(total > 0)) {
    pushGap(gaps, triggerType, asset, 'missing-reading', ['liquidation-map-total-notional-usd'])
    return
  }
  const candidates: { side: 'below' | 'above'; distance: number; notional: number }[] = []
  if (belowDistance !== undefined && belowNotional !== undefined) {
    candidates.push({ side: 'below', distance: Math.abs(belowDistance), notional: belowNotional })
  }
  if (aboveDistance !== undefined && aboveNotional !== undefined) {
    candidates.push({ side: 'above', distance: Math.abs(aboveDistance), notional: aboveNotional })
  }
  if (candidates.length === 0) {
    pushGap(gaps, triggerType, asset, 'missing-reading', [
      'liquidation-band-below-distance-pct', 'liquidation-band-above-distance-pct'
    ])
    return
  }
  const nearest = [...candidates].sort((left, right) => left.distance - right.distance)[0]!
  const policy = positioningGatePolicy.liquidationBandNear
  if (nearest.distance > policy.nearDistancePct) return
  const share = nearest.notional / total
  if (!(share >= policy.minimumThicknessShare)) return
  hits.push(Object.freeze({
    triggerType, asset,
    strength: nearest.distance <= policy.extremeDistancePct ? 'high' : 'medium',
    observedAt, bucketMs: signalBucketMs, moduleId: 'open-interest', side: nearest.side,
    values: Object.freeze({
      distancePct: round2(nearest.distance),
      thicknessShare: round2(share * 100),
      bandNotionalUsd: nearest.notional,
      totalNotionalUsd: total
    })
  }))
}

function evaluateFundingPreSettlement(
  reading: PositioningGateAssetState,
  asset: PositioningGateAsset,
  asOfMs: number,
  hits: PositioningTriggerHit[],
  gaps: PositioningTriggerGap[]
): void {
  const triggerType: PositioningGateTriggerId = 'funding-pre-settlement'
  const next = reading.fundingNextSettlementAt === undefined ? undefined : Date.parse(reading.fundingNextSettlementAt)
  if (next === undefined || !Number.isFinite(next)) {
    pushGap(gaps, triggerType, asset, 'missing-reading', ['funding-next-settlement-at'])
    return
  }
  const leadMs = next - asOfMs
  if (leadMs <= 0 || leadMs > positioningGatePolicy.fundingPreSettlement.leadMs) {
    // 不在结算前窗口：这是正常安静，不是缺口。
    pushGap(gaps, triggerType, asset, 'not-applicable', ['funding-next-settlement-at'])
    return
  }
  const estimated = finite(reading.fundingEstimatedRatePct)
  const previous = finite(reading.fundingRatePct)
  if (estimated === undefined || previous === undefined) {
    pushGap(gaps, triggerType, asset, 'missing-reading', ['funding-estimated-rate-percent'])
    return
  }
  const policy = positioningGatePolicy.fundingPreSettlement
  const flips = signOf(estimated) !== 0 && signOf(previous) !== 0 && signOf(estimated) !== signOf(previous)
      && Math.abs(estimated) >= policy.flipFloorPct
  const crowded = Math.abs(estimated) >= policy.crowdedPct
  if (!flips && !crowded) return
  hits.push(Object.freeze({
    triggerType, asset,
    strength: Math.abs(estimated) >= policy.crowdedPct ? 'high' : 'medium',
    observedAt: new Date(next).toISOString(),
    bucketMs: fundingSignFlipPolicy.settlementMs, moduleId: 'funding-rate',
    values: Object.freeze({
      estimatedFundingRatePct: estimated,
      previousFundingRatePct: previous,
      minutesToSettlement: Math.max(0, Math.round(leadMs / MINUTE_MS))
    })
  }))
}

function evaluateQuadrant(
  reading: PositioningGateAssetState,
  asset: PositioningGateAsset,
  observedAt: string,
  hits: PositioningTriggerHit[],
  gaps: PositioningTriggerGap[]
): void {
  const policy = positioningGatePolicy.quadrant
  const price4h = finite(reading.priceReturn4hPct)
  const oi4h = finite(reading.openInterestChange4hPct)
  if (price4h === undefined || oi4h === undefined) {
    pushGap(gaps, 'new-long', asset, 'missing-reading', ['price-return-4h', 'open-interest-change-4h-pct'])
    return
  }
  let triggerType: 'new-long' | 'new-short' | 'short-covering' | undefined
  if (price4h >= policy.priceMove4hPct && oi4h <= -policy.openInterestMove4hPct) triggerType = 'short-covering'
  else if (price4h >= policy.priceMove4hPct && oi4h >= policy.openInterestMove4hPct) triggerType = 'new-long'
  else if (price4h <= -policy.priceMove4hPct && oi4h >= policy.openInterestMove4hPct) triggerType = 'new-short'
  if (triggerType === undefined) return
  const price15m = finite(reading.priceReturn15mPct)
  const oi15m = finite(reading.openInterestChange15mPct)
  const escalate = price15m !== undefined && oi15m !== undefined && (
    triggerType === 'short-covering'
      ? price15m >= policy.escalationPrice15mPct && oi15m <= -policy.escalationOpenInterest15mPct
      : triggerType === 'new-long'
        ? price15m >= policy.escalationPrice15mPct && oi15m >= policy.escalationOpenInterest15mPct
        : price15m <= -policy.escalationPrice15mPct && oi15m >= policy.escalationOpenInterest15mPct
  )
  hits.push(Object.freeze({
    triggerType, asset, strength: escalate ? 'high' : 'medium',
    observedAt, bucketMs: quadrantBucketMs, moduleId: 'open-interest',
    values: Object.freeze({
      priceReturn4hPct: round2(price4h),
      openInterestChange4hPct: round2(oi4h),
      ...(price15m === undefined ? {} : { priceReturn15mPct: round2(price15m) }),
      ...(oi15m === undefined ? {} : { openInterestChange15mPct: round2(oi15m) })
    })
  }))
}

function evaluateDivergence(
  reading: PositioningGateAssetState,
  asset: PositioningGateAsset,
  observedAt: string,
  hits: PositioningTriggerHit[],
  gaps: PositioningTriggerGap[]
): void {
  const triggerType: PositioningGateTriggerId = 'divergence'
  const topNow = finite(reading.ratioTopPositions)
  const topPrev = finite(reading.ratioTopPositionsPrevious)
  const allNow = finite(reading.ratioAllAccounts)
  const allPrev = finite(reading.ratioAllAccountsPrevious)
  if (topNow === undefined || topPrev === undefined || allNow === undefined || allPrev === undefined) {
    pushGap(gaps, triggerType, asset, 'missing-reading', [
      'long-short-ratio-top-position', 'long-short-ratio-all-account'
    ])
    return
  }
  if (!(topPrev > 0) || !(allPrev > 0)) {
    pushGap(gaps, triggerType, asset, 'missing-reading', ['long-short-ratio-top-position', 'long-short-ratio-all-account'])
    return
  }
  const topChange = ((topNow / topPrev) - 1) * 100
  const allChange = ((allNow / allPrev) - 1) * 100
  const policy = positioningGatePolicy.divergence
  if (signOf(topChange) === signOf(allChange)) return
  if (Math.abs(topChange) < policy.changePct || Math.abs(allChange) < policy.changePct) return
  const strong = Math.abs(topChange) >= policy.strongChangePct && Math.abs(allChange) >= policy.strongChangePct
  hits.push(Object.freeze({
    triggerType, asset, strength: strong ? 'high' : 'medium',
    observedAt, bucketMs: divergenceBucketMs, moduleId: 'open-interest',
    values: Object.freeze({
      topPositionsChangePct: round2(topChange),
      allAccountsChangePct: round2(allChange),
      longShortRatioTopPosition: topNow,
      longShortRatioAllAccount: allNow
    })
  }))
}

/* ---------- 日常状态读数与跨档 ---------- */

export type PositioningTierReading = Readonly<{
  positionState: PositioningPositionStateReading
  fundingTier: 'neutral' | 'tight' | 'crowded' | 'unknown'
  distanceTier: 'far' | 'near' | 'close' | 'unknown'
  openInterestPercentileTier: 'high' | 'normal' | 'low' | 'unknown'
  ratioPercentileTier: 'high' | 'normal' | 'low' | 'unknown'
}>

export type PositioningTierSnapshot = Readonly<Record<PositioningGateAsset, PositioningTierReading>>

function fundingTierOf(ratePct: number | undefined): PositioningTierReading['fundingTier'] {
  const rate = finite(ratePct)
  if (rate === undefined) return 'unknown'
  const abs = Math.abs(rate)
  if (abs >= positioningPolicy.fundingCrowdedPct) return 'crowded'
  if (abs > positioningPolicy.fundingNeutralBandPct) return 'tight'
  return 'neutral'
}

function distanceTierOf(state: PositioningGateAssetState): PositioningTierReading['distanceTier'] {
  const distances = [state.liquidationBandBelowDistancePct, state.liquidationBandAboveDistancePct]
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    .map(Math.abs)
  if (distances.length === 0) return 'unknown'
  const nearest = Math.min(...distances)
  const policy = positioningGatePolicy.liquidationBandNear
  if (nearest <= policy.extremeDistancePct) return 'close'
  if (nearest <= policy.nearDistancePct) return 'near'
  return 'far'
}

function percentileTierOf(percentile: number | undefined): PositioningTierReading['openInterestPercentileTier'] {
  const value = finite(percentile)
  if (value === undefined) return 'unknown'
  if (value >= positioningGatePolicy.quantiles.openInterestGrowth) return 'high'
  if (value <= 100 - positioningGatePolicy.quantiles.openInterestGrowth) return 'low'
  return 'normal'
}

/** 一次日常读数：每个资产的象限、费率档、强平带距离档、分位档。 */
export function evaluateDailyTiers(state: PositioningGateState): PositioningTierSnapshot {
  return Object.freeze(Object.fromEntries(positioningGateAssets.map(asset => {
    const reading = state.assets[asset]
    return [asset, Object.freeze({
      positionState: resolvePositionState({
        ...(finite(reading.openInterestChange24hPct) === undefined ? {} : { openInterestChange24hPct: reading.openInterestChange24hPct }),
        ...(finite(reading.priceReturn24hPct) === undefined ? {} : { priceReturn24hPct: reading.priceReturn24hPct })
      }),
      fundingTier: fundingTierOf(reading.fundingRatePct),
      distanceTier: distanceTierOf(reading),
      openInterestPercentileTier: percentileTierOf(reading.openInterestChange4hPercentile),
      ratioPercentileTier: percentileTierOf(reading.ratioTopPositionsPercentile)
    })] as const
  })) as PositioningTierSnapshot)
}

export type PositioningTierCross =
  | 'position-state-change'
  | 'funding-tier-change'
  | 'distance-tier-change'
  | 'open-interest-percentile-tier-change'
  | 'ratio-percentile-tier-change'

/** 与上一次读数比，哪些档跨了线（第一次读数没有上一次，不跨）。 */
export function crossedTiers(
  previous: PositioningTierSnapshot | undefined,
  next: PositioningTierSnapshot
): readonly Readonly<{ asset: PositioningGateAsset; cross: PositioningTierCross }>[] {
  if (previous === undefined) return Object.freeze([])
  const crossed: { asset: PositioningGateAsset; cross: PositioningTierCross }[] = []
  for (const asset of positioningGateAssets) {
    const before = previous[asset]
    const after = next[asset]
    if (before === undefined) continue
    if (before.positionState.state !== after.positionState.state) {
      crossed.push({ asset, cross: 'position-state-change' })
    }
    if (before.fundingTier !== after.fundingTier && before.fundingTier !== 'unknown' && after.fundingTier !== 'unknown') {
      crossed.push({ asset, cross: 'funding-tier-change' })
    }
    if (before.distanceTier !== after.distanceTier && before.distanceTier !== 'unknown' && after.distanceTier !== 'unknown') {
      crossed.push({ asset, cross: 'distance-tier-change' })
    }
    if (before.openInterestPercentileTier !== after.openInterestPercentileTier
      && before.openInterestPercentileTier !== 'unknown' && after.openInterestPercentileTier !== 'unknown') {
      crossed.push({ asset, cross: 'open-interest-percentile-tier-change' })
    }
    if (before.ratioPercentileTier !== after.ratioPercentileTier
      && before.ratioPercentileTier !== 'unknown' && after.ratioPercentileTier !== 'unknown') {
      crossed.push({ asset, cross: 'ratio-percentile-tier-change' })
    }
  }
  return Object.freeze(crossed)
}

/** 这次运行是否落在结算点之后的一小段窗口内（完整版日常读数）。 */
export function isSettlementReading(state: PositioningGateState): boolean {
  const asOfMs = Date.parse(state.asOf)
  if (!Number.isFinite(asOfMs)) return false
  for (const asset of positioningGateAssets) {
    const next = state.assets[asset].fundingNextSettlementAt
    if (next === undefined) continue
    const nextMs = Date.parse(next)
    if (!Number.isFinite(nextMs)) continue
    const lastSettlement = nextMs - fundingSignFlipPolicy.settlementMs
    if (asOfMs >= lastSettlement && asOfMs - lastSettlement <= signalBucketMs) return true
  }
  return false
}
