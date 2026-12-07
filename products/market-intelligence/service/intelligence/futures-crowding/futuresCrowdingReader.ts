import { longShortRatioPolicy, type LongShortRatioResult } from '../../../contracts/longShortRatio'
import { liquidationMapReferencePolicy, type LiquidationMapReferenceResult } from '../../../contracts/liquidationMapReference'
import { footprintDensityPolicy, type FootprintDensityResult } from '../../../contracts/footprintDensity'
import {
  FUTURES_CROWDING_FRESHNESS_MS, type FuturesCrowdingReadSource, type FuturesCrowdingStorageWrite
} from '../../../contracts/futuresCrowdingReadPath'

/**
 * 三项按需读的**库优先**入口（2026-12-07，用户拍板落库）。
 *
 * 顺序只有一条：**库新鲜就直接答，一次请求都不发**；库空或过期才现取，取到回写。
 * 这样界面上「打开面板」不再花额度，也不会因为 10 次/分钟被自己打光。
 *
 * 三条不变式：
 * - 新鲜度用**同一个常量**（2 小时）——界面、分析快照、这里共用一份，别各判一套；
 * - 现取的失败**不回写**（不许把空集写成「采过了」）；
 * - 回写走 store 的采集时刻单调规则，并发与旧缓存都不会盖掉新数。
 */
export function createFuturesCrowdingReader(deps: Readonly<{
  read: FuturesCrowdingReadSource
  /**
   * 多空比的**首选**读取（币安直连，2026-12-07 用户定）。0xRouter 那份降为备源：
   * 只有它读不到时才走 `read.ratios`，回退不改变用户的选择、也不写进任何设置。
   * 不传就仍以 0xRouter 为首选（老接线与测试不用改）。
   */
  ratioPrimary?: FuturesCrowdingReadSource['ratios']
  store: FuturesCrowdingStorageWrite
  now?: () => string
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
}>) {
  const now = deps.now ?? (() => new Date().toISOString())
  /**
   * 库命中的判据**与图上那两条口径一致**（2026-12-07 真机：库里有 167 行、最新 1h44m 前，
   * 却没命中又去请求，撞了 429）：
   * - 末点最多落后**两个桶**（小时数据的时间戳是这一小时的起点，最新已收盘桶会早至 ~2 小时）；
   * - 首末跨度要**盖满窗口**（`windowMs - 2 * barMs`），否则那是半条曲线，不是这份读数。
   */
  const fresh = (bucketMs: number, asOfMs: number, barMs: number, threshold: number): boolean =>
    Number.isFinite(asOfMs) && asOfMs - bucketMs <= Math.max(threshold, 2 * barMs)
  const covers = (oldestMs: number, newestMs: number, windowMs: number, barMs: number): boolean =>
    newestMs - oldestMs >= windowMs - 2 * barMs

  async function ratios(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LongShortRatioResult> {
    const asOfMs = Date.parse(input.asOf)
    const cached = await deps.store.readRatioSeries({ asset: input.asset, asOf: input.asOf, windowMs: longShortRatioPolicy.windowMs })
    if (cached.state === 'available' && cached.value.length > 0) {
      const newest = cached.value.at(-1)!.bucketMs
      const oldest = cached.value[0]!.bucketMs
      if (fresh(newest, asOfMs, longShortRatioPolicy.barMs, FUTURES_CROWDING_FRESHNESS_MS.ratio)
        && covers(oldest, newest, longShortRatioPolicy.windowMs, longShortRatioPolicy.barMs)) {
        const points = longShortRatioPolicy.series.map((series) => cached.value.map((row) => ({
          observedAt: new Date(row.bucketMs).toISOString(),
          ratio: series === 'topPositions' ? row.topPositions : series === 'topAccounts' ? row.topAccounts : row.allAccounts
        })))
        const record: Record<string, readonly { observedAt: string; ratio: number }[]> = {}
        longShortRatioPolicy.series.forEach((series, index) => { record[series] = points[index]! })
        return {
          state: 'available', asOf: input.asOf, asset: input.asset,
          barMs: longShortRatioPolicy.barMs, windowMs: longShortRatioPolicy.windowMs,
          points: record as Extract<LongShortRatioResult, { state: 'available' }>['points']
        }
      }
    }
    const primary = deps.ratioPrimary === undefined ? undefined : await deps.ratioPrimary(input)
    const fetched = primary !== undefined && primary.state === 'available'
      ? primary
      : await deps.read.ratios(input)
    if (fetched.state === 'available') {
      // 回写：一个点一行（多空比的桶是源点时间戳）。写失败不影响这次读数。
      const collectedAt = now()
      for (const series of longShortRatioPolicy.series) {
        void series
      }
      const times = fetched.points.topPositions.map((point) => point.observedAt)
      for (const at of times) {
        const bucket = {
          bucketMs: Date.parse(at),
          topPositions: fetched.points.topPositions.find((point) => point.observedAt === at)?.ratio ?? 0,
          topAccounts: fetched.points.topAccounts.find((point) => point.observedAt === at)?.ratio ?? 0,
          allAccounts: fetched.points.allAccounts.find((point) => point.observedAt === at)?.ratio ?? 0
        }
        void deps.store.upsertRatio({ asset: input.asset, bucket, collectedAt })
      }
    }
    return fetched
  }

  async function footprint(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<FootprintDensityResult> {
    const asOfMs = Date.parse(input.asOf)
    const [btc, eth] = await Promise.all([
      deps.store.readFootprint({ asset: 'btc', asOf: input.asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint }),
      deps.store.readFootprint({ asset: 'eth', asOf: input.asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint })
    ])
    if (btc.state === 'available' && eth.state === 'available'
      && fresh(btc.value.collectedBucketMs, asOfMs, btc.value.barMs, FUTURES_CROWDING_FRESHNESS_MS.footprint)
      && fresh(eth.value.collectedBucketMs, asOfMs, eth.value.barMs, FUTURES_CROWDING_FRESHNESS_MS.footprint)) {
      return {
        state: 'available',
        asOf: input.asOf,
        windowMs: footprintDensityPolicy.windowMs,
        barMs: btc.value.barMs,
        bars: Math.min(btc.value.bars, eth.value.bars),
        bands: {
          btc: btc.value.bands.map((band) => ({ lowPrice: band.lowPrice, highPrice: band.highPrice, buyVolume: band.buyBase, sellVolume: band.sellBase })),
          eth: eth.value.bands.map((band) => ({ lowPrice: band.lowPrice, highPrice: band.highPrice, buyVolume: band.buyBase, sellVolume: band.sellBase }))
        }
      }
    }
    return deps.read.footprint(input)
  }

  async function liquidationMap(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LiquidationMapReferenceResult> {
    const asOfMs = Date.parse(input.asOf)
    const cached = await deps.store.readLiquidation({ asset: input.asset, asOf: input.asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.liquidation })
    if (cached.state === 'available' && fresh(cached.value.collectedBucketMs, asOfMs, 3_600_000, FUTURES_CROWDING_FRESHNESS_MS.liquidation)) {
      return {
        state: 'available',
        asOf: input.asOf,
        asset: input.asset,
        lastPrice: cached.value.lastPrice,
        rangeLow: cached.value.rangeLow,
        rangeHigh: cached.value.rangeHigh,
        notionalUnit: liquidationMapReferencePolicy.notionalUnit,
        estimated: liquidationMapReferencePolicy.estimated,
        levels: cached.value.levels
      }
    }
    const fetched = await deps.read.liquidationMap(input)
    if (fetched.state === 'available') {
      void deps.store.upsertLiquidation({
        asset: input.asset,
        windowStartMs: Date.parse(fetched.asOf) - 7 * 24 * 3_600_000,
        windowEndMs: Date.parse(fetched.asOf),
        lastPrice: fetched.lastPrice,
        rangeLow: fetched.rangeLow,
        rangeHigh: fetched.rangeHigh,
        levels: fetched.levels,
        collectedAt: now()
      })
    }
    return fetched
  }

  return Object.freeze({ ratios, footprint, liquidationMap })
}
