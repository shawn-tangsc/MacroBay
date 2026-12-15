import { FUTURES_CROWDING_FRESHNESS_MS } from '../../../contracts/futuresCrowdingReadPath'
import { cockpitFailureCodes, cockpitFreshnessMs, completeHourlyBuckets, isSegmentStale, medianPrice, sameBucketRatios, whalePriceMismatch, type SegmentState } from './cockpitReadPort'
import { sentimentBucket, sentimentFreshnessMs, volatility24hPct, type SentimentReading, type VolatilityReading } from './cockpitDials'
import { cockpitRiskReading, type CockpitRiskReading } from '../../../contracts/cockpitRisk'
import type { CockpitStore } from '../store/cockpitStore'

/**
 * `readCockpitReadings({asset, asOf})`：驾驶舱唯一的读数入口（技术文档第二版 §2）。
 *
 * 规则只有一套，写在这里一次：
 * - **有库的段**（多空比 / 净头寸 / CVD / 主动买卖 / 爆仓 / 最大痛点 / 鲸鱼）：先查库；
 *   库里有数据就**零请求**返回；**只有库里从未有数据**才现取一次，取到回写。
 * - **没库的段**（基差、跨所费率差）：打开时现取，不落库——它们是快照，落库价值低。
 * - `payload.asset !== request.asset` → 丢弃并给 `asset-mismatch`（切资产时上一个响应还在路上，
 *   正是这样画错页的）。
 * - 鲸鱼中位开仓价偏离现价 >20% → 整段 `unavailable` + `whale-price-mismatch`。
 * - 每段自带 `asOf` 与 `stale`（分段新鲜度），界面不再算第二份。
 * - 429 退避是**页面的运行状态**，读口只回 `failureCode`，不进灯位。
 */
export type CockpitSegment<T> = SegmentState<T>

export type CockpitReadings = Readonly<{
  asset: 'btc' | 'eth'
  asOf: string
  ratios: CockpitSegment<Readonly<{ bucketAt: string; topPositions: number; topAccounts: number; allAccounts: number }>>
  netPosition: CockpitSegment<readonly Readonly<{ bucketMs: number; netLongBase: number; netShortBase: number }>[]>
  liquidation: CockpitSegment<Readonly<{ coverageHours: number; longUsd24h: number; shortUsd24h: number }>>
  maxPain: CockpitSegment<Readonly<{ range: string; maxLongPrice: number; maxShortPrice: number }>>
  whale: CockpitSegment<Readonly<{
    medianEntryPrice: number
    longPositions: number
    shortPositions: number
    topPositionUsd: number
  }>>
  basis: CockpitSegment<Readonly<{ basisRate: number; futuresPrice: number; indexPrice: number }>>
  fundingArbitrage: CockpitSegment<Readonly<{ spreadPp: number; venues: number; binanceRatePercent8h: number }>>
  /** 24h 实现波动率（%）：0 根 empty、<90 根 coverage-incomplete 带 bars、≤0 shape-rejected。 */
  volatility: CockpitSegment<Readonly<{ vol24hPct: number; bars: number; expectedBars: number }>>
  /** 情绪（日频）：score + 五档档位；新鲜度 36 小时，不是 4 小时。 */
  sentiment: CockpitSegment<SentimentReading>
  /**
   * 现价与「离清算带多远」：**中央表指针、结论句、底尺旗子三处只读这一段**。
   * 它是 `cockpitRiskReading` 一次算出来的，界面不许再拿现价与带去减一遍。
   */
  risk: CockpitSegment<CockpitRiskReading>
  /** 持仓名义额与 24 小时变化（结论句第一分句用）。 */
  openInterest: CockpitSegment<Readonly<{ notionalUsd: number; change24hPct: number }>>
}>

export type CockpitReadDeps = Readonly<{
  /** 有库的七族。 */
  store: Pick<CockpitStore,
    'readNetPositionSeries' | 'readLiquidationBuckets' | 'readMaxPain' | 'readWhaleAgg' | 'readWhaleTop'>
  /** 既有持仓/多空比库（ratio 与现价都从这里来）。 */
  ratioSeries: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<
    Readonly<{ state: 'available'; points: Parameters<typeof sameBucketRatios>[0] } | { state: 'empty' } | { state: 'unavailable' }>>
  /** 没库的段：打开时现取一次。返回 `unavailable` 就如实报，不编。 */
  remote: Readonly<{
    netPosition: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<readonly Readonly<{ bucketMs: number; netLongBase: number; netShortBase: number }>[] | undefined>
    liquidationBuckets: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<readonly Readonly<{ bucketMs: number; longUsd: number; shortUsd: number }>[] | undefined>
    maxPain: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<Readonly<{ maxLongPrice: number; maxShortPrice: number; range: string }> | undefined>
    whale: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<readonly Readonly<{
      coin: string; direction: 'long' | 'short'; entryPrice: number; leverage: number
      liquidationPrice: number; sizeBase: number; positionUsd: number; marginUsd: number
    }>[] | undefined>
    basis: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<Readonly<{ basisRate: number; futuresPrice: number; indexPrice: number }> | undefined>
    arbitrage: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<Readonly<{ venues: Readonly<Record<string, number>> }> | undefined>
    markPrice: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<number | undefined>
    /** 既有采集写下的 15 分钟收盘价（升序）；拿不到就是 undefined，不编。 */
    closes15m: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<readonly number[] | undefined>
    /** 恐惧贪婪指数既有库：分数 + 那一刻的时刻。 */
    sentiment: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<Readonly<{ score: number; asOf: string }> | undefined>
    /** 清算地图档位（模型估算）：中央表要「离得最近的那条带」，不落库、读既有快照。 */
    liquidationLevels: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<readonly Readonly<{ price: number; notionalUsd: number }>[] | undefined>
    /** 持仓名义额：现价那一根与 24 小时前那一根（同一张 15 分钟表，零请求）。 */
    openInterest: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<Readonly<{ notionalUsd: number; ago24hUsd: number }> | undefined>
    binanceFundingPercent8h: (input: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<number | undefined>
  }>
  /** 每段各自的失败码来源：429 时由页面退避，读口只把码传出去。 */
  failureCode?: string
}>

const HOUR = 60 * 60 * 1_000

function segmentFromStored<T>(input: Readonly<{
  asOf: string
  read: Readonly<{ state: 'available'; value: T } | { state: 'empty' } | { state: 'unavailable' }>
  segmentAsOf: string
  freshnessMs: number
  failureCode: string
}>): CockpitSegment<T> {
  const stale = isSegmentStale(input.asOf, input.segmentAsOf, input.freshnessMs)
  if (input.read.state === 'available') return { state: 'ready', value: input.read.value, asOf: input.segmentAsOf, stale }
  if (input.read.state === 'empty') return { state: 'empty', asOf: input.segmentAsOf, stale }
  return { state: 'unavailable', asOf: input.segmentAsOf, stale, failureCode: input.failureCode }
}

/** 无库段的统一包装：取不到就是 unavailable，没有「旧数」可回退（文档 §2.5）。 */
function segmentFromRemote<T>(input: Readonly<{
  asOf: string
  value: T | undefined
  failureCode: string
}>): CockpitSegment<T> {
  if (input.value === undefined) {
    return { state: 'unavailable', asOf: input.asOf, stale: false, failureCode: input.failureCode }
  }
  return { state: 'ready', value: input.value, asOf: input.asOf, stale: false }
}

export async function readCockpitReadings(
  request: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>,
  deps: CockpitReadDeps
): Promise<CockpitReadings> {
  const failureCode = deps.failureCode ?? cockpitFailureCodes.unavailable
  const windowMs = 24 * HOUR

  const ratiosRaw = await deps.ratioSeries({ asset: request.asset, asOf: request.asOf })
  const ratios: CockpitSegment<NonNullable<CockpitReadings['ratios'] extends CockpitSegment<infer T> ? T : never>> =
    ratiosRaw.state === 'available'
      ? (() => {
          const same = sameBucketRatios(ratiosRaw.points)
          if (same === undefined) {
            return { state: 'unavailable' as const, asOf: request.asOf, stale: false, failureCode }
          }
          return {
            state: 'ready' as const, value: same, asOf: same.bucketAt,
            stale: isSegmentStale(request.asOf, same.bucketAt, cockpitFreshnessMs.hourly)
          }
        })()
      : ratiosRaw.state === 'empty'
        ? { state: 'empty' as const, asOf: request.asOf, stale: false }
        : { state: 'unavailable' as const, asOf: request.asOf, stale: false, failureCode }

  const [netStored, liqStored, painStored, whaleAggStored, whaleTopStored] = await Promise.all([
    deps.store.readNetPositionSeries({ asset: request.asset, asOf: request.asOf, windowMs }),
    deps.store.readLiquidationBuckets({ asset: request.asset, asOf: request.asOf, windowMs }),
    deps.store.readMaxPain({ asset: request.asset, asOf: request.asOf, windowMs }),
    deps.store.readWhaleAgg({ asset: request.asset, asOf: request.asOf, windowMs: 8 * HOUR }),
    deps.store.readWhaleTop({ asset: request.asset, asOf: request.asOf, windowMs: 8 * HOUR })
  ])

  // 库里从未有数据才现取一次；有数据就零请求。
  const netValue = netStored.state === 'available'
    ? netStored.value
    : await deps.remote.netPosition({ asset: request.asset, asOf: request.asOf })
  const netPosition: CockpitSegment<readonly Readonly<{ bucketMs: number; netLongBase: number; netShortBase: number }>[]> =
    netValue === undefined
      ? { state: 'unavailable', asOf: request.asOf, stale: false, failureCode }
      : {
          state: 'ready', value: netValue,
          asOf: new Date(netValue.at(-1)?.bucketMs ?? Date.parse(request.asOf)).toISOString(),
          stale: netValue.length === 0
        }

  const liqBuckets = liqStored.state === 'available'
    ? liqStored.value
    : await deps.remote.liquidationBuckets({ asset: request.asset, asOf: request.asOf })
  const liquidation: CockpitSegment<Readonly<{ coverageHours: number; longUsd24h: number; shortUsd24h: number }>> =
    liqBuckets === undefined
      ? { state: 'unavailable', asOf: request.asOf, stale: false, failureCode }
      : (() => {
          const coverageHours = completeHourlyBuckets({ asOf: request.asOf, buckets: liqBuckets })
          if (coverageHours === 0) return { state: 'empty' as const, asOf: request.asOf, stale: false }
          const last24 = liqBuckets.slice(-24)
          return {
            state: 'ready' as const,
            value: {
              coverageHours,
              longUsd24h: last24.reduce((sum, bucket) => sum + bucket.longUsd, 0),
              shortUsd24h: last24.reduce((sum, bucket) => sum + bucket.shortUsd, 0)
            },
            asOf: new Date(liqBuckets.at(-1)!.bucketMs).toISOString(),
            stale: isSegmentStale(request.asOf, new Date(liqBuckets.at(-1)!.bucketMs).toISOString(), cockpitFreshnessMs.snapshot)
          }
        })()

  const painValue = painStored.state === 'available' && painStored.value.length > 0
    ? painStored.value.at(-1)
    : await deps.remote.maxPain({ asset: request.asset, asOf: request.asOf })
  const maxPain = segmentFromRemote({
    asOf: request.asOf, failureCode,
    value: painValue === undefined
      ? undefined
      : { range: painValue.range, maxLongPrice: painValue.maxLongPrice, maxShortPrice: painValue.maxShortPrice }
  })

  const markPrice = await deps.remote.markPrice({ asset: request.asset, asOf: request.asOf })
  const whaleRows = whaleAggStored.state === 'available' && whaleTopStored.state === 'available'
    ? undefined
    : await deps.remote.whale({ asset: request.asset, asOf: request.asOf })
  const whale = (() => {
    const rows = whaleRows
    if (rows === undefined) {
      return { state: 'unavailable' as const, asOf: request.asOf, stale: false, failureCode }
    }
    // 只认本页资产的仓位：链上快照是全币种的。
    const mine = rows.filter((row) => row.coin.toUpperCase() === request.asset.toUpperCase())
    if (mine.length === 0) return { state: 'empty' as const, asOf: request.asOf, stale: false }
    const medianEntryPrice = medianPrice(mine.map((row) => row.entryPrice))
    if (medianEntryPrice === undefined) return { state: 'empty' as const, asOf: request.asOf, stale: false }
    if (whalePriceMismatch(medianEntryPrice, markPrice)) {
      // 样本错位：金额再好看也不能画。
      return { state: 'unavailable' as const, asOf: request.asOf, stale: false, failureCode: cockpitFailureCodes.whalePriceMismatch }
    }
    return {
      state: 'ready' as const,
      value: {
        medianEntryPrice,
        longPositions: mine.filter((row) => row.direction === 'long').length,
        shortPositions: mine.filter((row) => row.direction === 'short').length,
        topPositionUsd: Math.max(...mine.map((row) => row.positionUsd))
      },
      asOf: request.asOf,
      stale: false
    }
  })()

  /**
   * 现价与风险距离：现价取采集时刻价（零请求），带取清算地图快照。
   * 没有带就是「读不到」而不是 0%——0% 会被读成「贴着清算带」，那是另一件事。
   */
  const liquidationLevels = await deps.remote.liquidationLevels({ asset: request.asset, asOf: request.asOf })
  const painPrices = maxPain.state === 'ready' ? maxPain.value : undefined
  const risk = segmentFromRemote({
    asOf: request.asOf, failureCode,
    value: cockpitRiskReading({
      asset: request.asset,
      markPrice,
      ...(liquidationLevels === undefined ? {} : { levels: liquidationLevels }),
      ...(painPrices === undefined ? {} : { maxShortPrice: painPrices.maxShortPrice })
    })
  })

  /** 持仓名义额：同一张 15 分钟表的现价那根与 24 小时前那根。 */
  const openInterestRaw = await deps.remote.openInterest({ asset: request.asset, asOf: request.asOf })
  const openInterest: CockpitSegment<Readonly<{ notionalUsd: number; change24hPct: number }>> =
    openInterestRaw === undefined || !(openInterestRaw.ago24hUsd > 0)
      ? { state: 'unavailable', asOf: request.asOf, stale: false, failureCode }
      : {
          state: 'ready',
          value: {
            notionalUsd: openInterestRaw.notionalUsd,
            change24hPct: ((openInterestRaw.notionalUsd - openInterestRaw.ago24hUsd) / openInterestRaw.ago24hUsd) * 100
          },
          asOf: request.asOf,
          stale: isSegmentStale(request.asOf, request.asOf, cockpitFreshnessMs.hourly)
        }

  // 没库的两段：打开时现取一次，不落库。
  const [basisRaw, arbitrageRaw, fundingRaw] = await Promise.all([
    deps.remote.basis({ asset: request.asset, asOf: request.asOf }),
    deps.remote.arbitrage({ asset: request.asset, asOf: request.asOf }),
    deps.remote.binanceFundingPercent8h({ asset: request.asset, asOf: request.asOf })
  ])
  const basis = segmentFromRemote({ asOf: request.asOf, failureCode, value: basisRaw })
  const binanceFundingPercent8h = fundingRaw
  const fundingArbitrage: CockpitSegment<Readonly<{ spreadPp: number; venues: number; binanceRatePercent8h: number }>> =
    arbitrageRaw === undefined || binanceFundingPercent8h === undefined
      ? { state: 'unavailable', asOf: request.asOf, stale: false, failureCode }
      : (() => {
          const rates = Object.values(arbitrageRaw.venues)
          if (rates.length === 0) return { state: 'empty' as const, asOf: request.asOf, stale: false }
          // 相减只在读口算一次：spread 是百分点差（×100 后相减）。
          const spreadPp = (Math.max(...rates) - Math.min(...rates)) * 100
          return {
            state: 'ready' as const,
            value: { spreadPp, venues: rates.length, binanceRatePercent8h: binanceFundingPercent8h },
            asOf: request.asOf, stale: false
          }
        })()

  // 波动率：读既有 15 分钟收盘价，按 volatile24hPct 一个实现算；三态各自带原因。
  const [closes, sentimentRaw] = await Promise.all([
    deps.remote.closes15m({ asset: request.asset, asOf: request.asOf }),
    deps.remote.sentiment({ asset: request.asset, asOf: request.asOf })
  ])
  const volatilityReading: VolatilityReading = closes === undefined
    ? { state: 'unavailable', failureCode: 'coverage-incomplete', bars: 0, expectedBars: 96 }
    : volatility24hPct(closes)
  const volatility: CockpitSegment<Readonly<{ vol24hPct: number; bars: number; expectedBars: number }>> =
    volatilityReading.state === 'available'
      ? {
          state: 'ready',
          value: { vol24hPct: volatilityReading.vol24hPct, bars: volatilityReading.bars, expectedBars: volatilityReading.expectedBars },
          asOf: request.asOf,
          stale: isSegmentStale(request.asOf, request.asOf, cockpitFreshnessMs.hourly)
        }
      : volatilityReading.state === 'empty'
        ? { state: 'empty', asOf: request.asOf, stale: false }
        : {
            state: 'unavailable', asOf: request.asOf, stale: false,
            failureCode: volatilityReading.failureCode
          }

  const senti = sentimentRaw === undefined ? undefined : sentimentBucket(sentimentRaw.score)
  const sentiment: CockpitSegment<SentimentReading> = sentimentRaw === undefined || senti === undefined
    ? { state: 'unavailable', asOf: request.asOf, stale: false, failureCode }
    : {
        state: 'ready', value: senti, asOf: sentimentRaw.asOf,
        stale: isSegmentStale(request.asOf, sentimentRaw.asOf, sentimentFreshnessMs)
      }

  return Object.freeze({
    asset: request.asset, asOf: request.asOf,
    ratios, netPosition, liquidation, maxPain, whale, basis, fundingArbitrage, volatility, sentiment,
    risk, openInterest
  })
}

/** 段新鲜度上限（给界面画 ⓘ 那张表用，避免界面再写一份）。 */
export const cockpitSegmentFreshness = Object.freeze({
  price: cockpitFreshnessMs.price,
  hourly: cockpitFreshnessMs.hourly,
  snapshot: cockpitFreshnessMs.snapshot,
  whale: cockpitFreshnessMs.whale,
  ratioSeries: FUTURES_CROWDING_FRESHNESS_MS.ratio
})
