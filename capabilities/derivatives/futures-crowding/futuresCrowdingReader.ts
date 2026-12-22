import { longShortRatioPolicy, type LongShortRatioResult } from '../contracts/longShortRatio'
import { liquidationMapReferencePolicy, type LiquidationMapReferenceResult } from '../contracts/liquidationMapReference'
import { footprintDensityPolicy, type FootprintDensityResult } from '../contracts/footprintDensity'
import {
  FUTURES_CROWDING_FRESHNESS_MS, type FuturesCrowdingReadSource, type FuturesCrowdingStorageWrite
} from '../contracts/futuresCrowdingReadPath'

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
    // 缓存里的 0 值坏行（旧回写把不齐的时间戳补 0 留下的）不是读数：过滤掉再判可用，
    // 否则会把非法点拼进 DTO、被 IPC 整份判 shape-rejected（2026-12-22 真机）。
    const cachedRows = cached.state === 'available'
      ? cached.value.filter((row) => [row.topPositions, row.topAccounts, row.allAccounts]
          .every((value) => Number.isFinite(value) && value > 0 && value < longShortRatioPolicy.maximumRatio))
      : []
    if (cachedRows.length > 0) {
      const newest = cachedRows.at(-1)!.bucketMs
      const oldest = cachedRows[0]!.bucketMs
      if (fresh(newest, asOfMs, longShortRatioPolicy.barMs, FUTURES_CROWDING_FRESHNESS_MS.ratio)
        && covers(oldest, newest, longShortRatioPolicy.windowMs, longShortRatioPolicy.barMs)) {
        const points = longShortRatioPolicy.series.map((series) => cachedRows.map((row) => ({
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
      // 只写三条序列都有的**共同时刻**：缺一条就不写那一桶，绝不用 0 补缺。
      const collectedAt = now()
      const positions = new Map(fetched.points.topPositions.map((point) => [point.observedAt, point.ratio]))
      const accounts = new Map(fetched.points.topAccounts.map((point) => [point.observedAt, point.ratio]))
      const all = new Map(fetched.points.allAccounts.map((point) => [point.observedAt, point.ratio]))
      const commonTimes = fetched.points.topPositions
        .map((point) => point.observedAt)
        .filter((at) => accounts.has(at) && all.has(at))
      for (const at of commonTimes) {
        const topPositions = positions.get(at)!
        const topAccounts = accounts.get(at)!
        const allAccounts = all.get(at)!
        if (![topPositions, topAccounts, allAccounts]
          .every((value) => Number.isFinite(value) && value > 0 && value < longShortRatioPolicy.maximumRatio)) continue
        const bucket = {
          bucketMs: Date.parse(at),
          topPositions, topAccounts, allAccounts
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
