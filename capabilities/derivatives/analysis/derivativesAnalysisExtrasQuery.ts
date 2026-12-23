import {
  DERIVATIVES_PERCENTILE_POLICY,
  aggregateBlockState,
  growthPercent,
  percentileRank,
  type DerivativesAnalysisAssetReading,
  type DerivativesAnalysisExtras,
  type DerivativesPercentileGap,
  type LiquidationBandsValues,
  type PercentileValues,
  type PremiumIndexValues
} from '../contracts/derivativesAnalysisExtras'

/**
 * X4 derivatives 分析读数三块的读口实现（2026-12-24）。
 *
 * 只读库/只走已装配读口：清算带读现有库快照（不现取外网）、分位从已有库序列算、
 * premiumIndex 走 cockpitRemote 同一 parser（币安公开端点）。每块独立四态、缺则具名缺口、不补 0。
 */
export type DerivativesAnalysisExtrasDeps = Readonly<{
  premiumIndex: (asset: 'btc' | 'eth') => Promise<
    | Readonly<{ state: 'available'; value: Readonly<{
        observedAtMs: number
        nextFundingTimeMs?: number
        estimatedFundingRatePercent8h?: number
      }> }>
    | Readonly<{ state: 'empty' }>
    | Readonly<{ state: 'unavailable' }>
  >
  basis: (asset: 'btc' | 'eth') => Promise<Readonly<{ basisRate: number }> | undefined>
  liquidation: (asset: 'btc' | 'eth', asOf: string) => Promise<
    | Readonly<{ state: 'available'; value: Readonly<{
        collectedBucketMs: number
        levels: readonly Readonly<{ price: number; notionalUsd: number }>[]
      }> }>
    | Readonly<{ state: 'empty' }>
    | Readonly<{ state: 'unavailable' }>
  >
  markPrice: (asset: 'btc' | 'eth') => Promise<number | undefined>
  openInterestSeries: (asset: 'btc' | 'eth', asOf: string) => Promise<
    readonly Readonly<{ observedAt: string; notionalUsd: number }>[] | undefined
  >
  fundingSeries: (asset: 'btc' | 'eth', asOf: string) => Promise<
    readonly Readonly<{ observedAt: string; ratePercent: number }>[] | undefined
  >
  ratioSeries: (asset: 'btc' | 'eth', asOf: string) => Promise<
    readonly Readonly<{ bucketMs: number; topPositions: number }>[] | undefined
  >
}>

const ASSETS = ['btc', 'eth'] as const
type Asset = (typeof ASSETS)[number]

export async function queryDerivativesAnalysisExtras(
  deps: DerivativesAnalysisExtrasDeps,
  asOf: string
): Promise<DerivativesAnalysisExtras> {
  const asOfMs = Date.parse(asOf)
  const readings: Record<'premiumIndex' | 'liquidationBands' | 'percentiles', Partial<Record<Asset, DerivativesAnalysisAssetReading<unknown>>>> = {
    premiumIndex: {},
    liquidationBands: {},
    percentiles: {}
  }
  for (const asset of ASSETS) {
    readings.premiumIndex[asset] = await premiumReading(deps, asset, asOfMs)
    readings.liquidationBands[asset] = await liquidationReading(deps, asset, asOf, asOfMs)
    readings.percentiles[asset] = await percentileReading(deps, asset, asOf, asOfMs)
  }
  return Object.freeze({
    asOf,
    premiumIndex: {
      state: aggregateBlockState(ASSETS.map((asset) => readings.premiumIndex[asset])),
      ...(readings.premiumIndex.btc === undefined ? {} : { btc: readings.premiumIndex.btc }),
      ...(readings.premiumIndex.eth === undefined ? {} : { eth: readings.premiumIndex.eth })
    } as DerivativesAnalysisExtras['premiumIndex'],
    liquidationBands: {
      state: aggregateBlockState(ASSETS.map((asset) => readings.liquidationBands[asset])),
      ...(readings.liquidationBands.btc === undefined ? {} : { btc: readings.liquidationBands.btc }),
      ...(readings.liquidationBands.eth === undefined ? {} : { eth: readings.liquidationBands.eth })
    } as DerivativesAnalysisExtras['liquidationBands'],
    percentiles: {
      state: aggregateBlockState(ASSETS.map((asset) => readings.percentiles[asset])),
      ...(readings.percentiles.btc === undefined ? {} : { btc: readings.percentiles.btc }),
      ...(readings.percentiles.eth === undefined ? {} : { eth: readings.percentiles.eth })
    } as DerivativesAnalysisExtras['percentiles']
  })
}

async function premiumReading(
  deps: DerivativesAnalysisExtrasDeps,
  asset: Asset,
  asOfMs: number
): Promise<DerivativesAnalysisAssetReading<PremiumIndexValues>> {
  if (!Number.isFinite(asOfMs)) return { state: 'unavailable', failureCode: 'invalid-as-of' }
  let result
  try {
    result = await deps.premiumIndex(asset)
  } catch {
    return { state: 'unavailable' }
  }
  if (result.state === 'empty') return { state: 'empty' }
  if (result.state !== 'available') return { state: 'unavailable' }
  const observedAt = new Date(result.value.observedAtMs).toISOString()
  if (asOfMs - result.value.observedAtMs > DERIVATIVES_PERCENTILE_POLICY.premiumIndexFreshnessMs) {
    return { state: 'stale', observedAt }
  }
  let basis
  try {
    basis = await deps.basis(asset)
  } catch {
    basis = undefined
  }
  return {
    state: 'available',
    observedAt,
    value: Object.freeze({
      nextFundingTime: result.value.nextFundingTimeMs === undefined
        ? null
        : new Date(result.value.nextFundingTimeMs).toISOString(),
      estimatedFundingRatePercent: result.value.estimatedFundingRatePercent8h ?? null,
      basisRatePercent: basis !== undefined && Number.isFinite(basis.basisRate) ? basis.basisRate * 100 : null
    })
  }
}

async function liquidationReading(
  deps: DerivativesAnalysisExtrasDeps,
  asset: Asset,
  asOf: string,
  asOfMs: number
): Promise<DerivativesAnalysisAssetReading<LiquidationBandsValues>> {
  if (!Number.isFinite(asOfMs)) return { state: 'unavailable', failureCode: 'invalid-as-of' }
  let result
  try {
    result = await deps.liquidation(asset, asOf)
  } catch {
    return { state: 'unavailable' }
  }
  if (result.state === 'empty') return { state: 'empty' }
  if (result.state !== 'available') return { state: 'unavailable' }
  const observedAt = new Date(result.value.collectedBucketMs).toISOString()
  if (asOfMs - result.value.collectedBucketMs > DERIVATIVES_PERCENTILE_POLICY.liquidationFreshnessMs) {
    return { state: 'stale', observedAt }
  }
  const levels = result.value.levels.filter((level) => Number.isFinite(level.price) && level.price > 0
    && Number.isFinite(level.notionalUsd))
  if (levels.length === 0) return { state: 'empty' }
  let markPrice: number | undefined
  try {
    markPrice = await deps.markPrice(asset)
  } catch {
    markPrice = undefined
  }
  return {
    state: 'available',
    observedAt,
    value: Object.freeze({
      levels: Object.freeze(levels.map((level) => Object.freeze({ price: level.price, notionalUsd: level.notionalUsd }))),
      totalNotionalUsd: levels.reduce((sum, level) => sum + level.notionalUsd, 0),
      ...(markPrice !== undefined && Number.isFinite(markPrice) && markPrice > 0 ? { markPrice } : {})
    })
  }
}

async function percentileReading(
  deps: DerivativesAnalysisExtrasDeps,
  asset: Asset,
  asOf: string,
  asOfMs: number
): Promise<DerivativesAnalysisAssetReading<PercentileValues>> {
  if (!Number.isFinite(asOfMs)) return { state: 'unavailable', failureCode: 'invalid-as-of' }
  const [oi, funding, ratio] = await Promise.all([
    deps.openInterestSeries(asset, asOf).catch(() => undefined),
    deps.fundingSeries(asset, asOf).catch(() => undefined),
    deps.ratioSeries(asset, asOf).catch(() => undefined)
  ])
  if (oi === undefined && funding === undefined && ratio === undefined) return { state: 'unavailable' }
  const gaps: DerivativesPercentileGap[] = []
  const value: {
    openInterestChange4hPct?: number
    openInterestChange4hPercentile?: number
    openInterestChange24hPercentile?: number
    fundingRatePercentile?: number
    ratioTopPositionsPercentile?: number
  } = {}

  const oiPolicy = DERIVATIVES_PERCENTILE_POLICY.openInterest
  if (oi === undefined) {
    gaps.push('open-interest-series', 'open-interest-change-4h', 'open-interest-change-24h')
  } else {
    const byTime = new Map<number, number>()
    for (const point of oi) {
      const at = Date.parse(point.observedAt)
      if (Number.isFinite(at) && Number.isFinite(point.notionalUsd) && point.notionalUsd > 0) byTime.set(at, point.notionalUsd)
    }
    const times = [...byTime.keys()].sort((left, right) => left - right)
    const growthSeries = (lagMs: number): number[] => {
      const samples: number[] = []
      for (const at of times) {
        const previous = byTime.get(at - lagMs)
        const current = byTime.get(at)
        if (previous === undefined || current === undefined) continue
        const growth = growthPercent(previous, current)
        if (growth !== undefined) samples.push(growth)
      }
      return samples
    }
    const latest = times.at(-1)
    const latestValue = latest === undefined ? undefined : byTime.get(latest)
    const current4h = latest === undefined || latestValue === undefined
      ? undefined
      : growthPercent(byTime.get(latest - oiPolicy.change4hMs) ?? Number.NaN, latestValue)
    const current24h = latest === undefined || latestValue === undefined
      ? undefined
      : growthPercent(byTime.get(latest - oiPolicy.change24hMs) ?? Number.NaN, latestValue)
    const samples4h = growthSeries(oiPolicy.change4hMs)
    const samples24h = growthSeries(oiPolicy.change24hMs)
    if (current4h !== undefined) value.openInterestChange4hPct = current4h
    if (current4h !== undefined && samples4h.length >= oiPolicy.minimumSamples) {
      const rank = percentileRank(samples4h, current4h)
      if (rank !== undefined) value.openInterestChange4hPercentile = rank
      else gaps.push('open-interest-change-4h')
    } else gaps.push('open-interest-change-4h')
    if (current24h !== undefined && samples24h.length >= oiPolicy.minimumSamples) {
      const rank = percentileRank(samples24h, current24h)
      if (rank !== undefined) value.openInterestChange24hPercentile = rank
      else gaps.push('open-interest-change-24h')
    } else gaps.push('open-interest-change-24h')
  }

  const fundingPolicy = DERIVATIVES_PERCENTILE_POLICY.funding
  if (funding === undefined) {
    gaps.push('funding-series', 'funding-rate')
  } else {
    const points = funding
      .map((point) => ({ at: Date.parse(point.observedAt), rate: point.ratePercent }))
      .filter((point) => Number.isFinite(point.at) && point.at <= asOfMs && point.at >= asOfMs - fundingPolicy.windowMs
        && Number.isFinite(point.rate))
      .sort((left, right) => left.at - right.at)
    const latest = points.at(-1)
    if (points.length < fundingPolicy.minimumSamples || latest === undefined) {
      gaps.push('funding-rate')
    } else {
      const rank = percentileRank(points.map((point) => point.rate), latest.rate)
      if (rank === undefined) gaps.push('funding-rate')
      else value.fundingRatePercentile = rank
    }
  }

  const ratioPolicy = DERIVATIVES_PERCENTILE_POLICY.ratio
  if (ratio === undefined) {
    gaps.push('ratio-series', 'long-short-ratio-top-position')
  } else {
    const rows = ratio.filter((row) => Number.isFinite(row.bucketMs) && row.bucketMs <= asOfMs
      && row.bucketMs >= asOfMs - ratioPolicy.windowMs && Number.isFinite(row.topPositions) && row.topPositions > 0)
      .sort((left, right) => left.bucketMs - right.bucketMs)
    const latest = rows.at(-1)
    if (rows.length < ratioPolicy.minimumSamples || latest === undefined) {
      gaps.push('long-short-ratio-top-position')
    } else {
      const rank = percentileRank(rows.map((row) => row.topPositions), latest.topPositions)
      if (rank === undefined) gaps.push('long-short-ratio-top-position')
      else value.ratioTopPositionsPercentile = rank
    }
  }

  return {
    state: 'available',
    observedAt: asOf,
    value: Object.freeze({ ...value, gaps: Object.freeze([...new Set(gaps)]) })
  }
}
