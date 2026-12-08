import { cockpitBucketOf, type CockpitAsset, type CockpitStore } from '../store/cockpitStore'
import { cockpitRemotePolicy, type CockpitRemote } from './cockpitRemote'
import type { WhalePosition } from './cockpitReadings'

/**
 * 六张驾驶舱表的采集（2026-12-08）。
 *
 * 这一层只做「串行取数 → 整桶删插」：与合约拥挤度那三项**并进同一个 4 小时作业**（不新开作业），
 * 顺序固定、每次请求之间至少隔 `minimumGapMs`；遇 429 按 `backoffMs` 退避重试一次，仍失败就记缺口。
 *
 * 三条实测逼出来的：
 * - **7 秒仍会撞限流**：源限 10 次/60 秒，间隔取 8 秒；
 * - **同桶重跑不翻倍**：所有写入按 UTC 整点桶 + 主键/整桶重写，重跑只覆盖不追加；
 * - **鲸鱼一次回全币种**：一份响应按自己的桶宽聚合成两币的 agg 与 Top，不按币再打一次。
 */
export const cockpitAggregationPolicy = Object.freeze({
  /** 鲸鱼聚合的价格档宽：BTC 300 美元、ETH 20 美元（2026-12-08 实测样本量决定）。 */
  whaleBandWidthByAsset: Object.freeze({ btc: 300, eth: 20 }),
  /** 每币每轮存的 Top 条数。 */
  whaleTopCount: 20,
  /** 爆仓单 Top 条数。 */
  liquidationOrderTopCount: 20,
  /** 最大痛点的 range：与驾驶舱「24 小时」同窗。 */
  maxPainRange: cockpitRemotePolicy.maxPainRange
})

export type CockpitCollectInput = Readonly<{
  asOf: string
  minimumGapMs: number
  minimumLiquidationOrderUsd: number
  whaleMaximumBodyBytes: number
}>

export type CockpitCollectorDeps = Readonly<{
  remote: CockpitRemote
  store: Pick<CockpitStore,
    'upsertNetPosition' | 'upsertLiquidationBucket' | 'upsertLiquidationOrderTop'
    | 'upsertMaxPain' | 'upsertWhaleAgg' | 'upsertWhaleTop'>
  sleep: (ms: number) => Promise<void>
  now?: () => number
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
}>

const ASSETS: readonly CockpitAsset[] = ['btc', 'eth']

export function createCockpitCollector(deps: CockpitCollectorDeps): Readonly<{
  collect: (input: CockpitCollectInput) => Promise<Readonly<{ written: number }>>
}> {
  const now = deps.now ?? Date.now
  let lastRequestAt = 0

  /** 串行节流：两次请求之间至少 `minimumGapMs`。第一次不等。 */
  async function throttle(minimumGapMs: number): Promise<void> {
    if (lastRequestAt === 0) return
    const wait = lastRequestAt + minimumGapMs - now()
    if (wait > 0) await deps.sleep(wait)
  }

  /** 一次取数：节流 → 取 → 429 时按退避再取一次。 */
  async function withThrottle<T>(minimumGapMs: number, read: () => Promise<T | undefined>): Promise<T | undefined> {
    await throttle(minimumGapMs)
    lastRequestAt = now()
    const first = await read()
    if (first !== undefined) return first
    if (deps.remote.lastFailure()?.reasonCode !== 'http-429') return undefined
    for (const backoff of [15_000, 30_000] as const) {
      await deps.sleep(backoff)
      lastRequestAt = now()
      const retried = await read()
      if (retried !== undefined) return retried
      if (deps.remote.lastFailure()?.reasonCode !== 'http-429') return undefined
    }
    return undefined
  }

  return {
    async collect(input) {
      const asOfMs = Date.parse(input.asOf)
      if (!Number.isFinite(asOfMs)) return { written: 0 }
      const bucketMs = cockpitBucketOf(asOfMs)
      let written = 0

      for (const asset of ASSETS) {
        const net = await withThrottle(input.minimumGapMs, () => deps.remote.netPosition({ asset, asOf: input.asOf }))
        if (net !== undefined) {
          for (const point of net) {
            if (await deps.store.upsertNetPosition({
              asset, bucketMs: cockpitBucketOf(point.bucketMs),
              netLongBase: point.netLongBase, netShortBase: point.netShortBase, collectedAt: input.asOf
            })) written += 1
          }
        }

        const buckets = await withThrottle(input.minimumGapMs, () => deps.remote.liquidationBuckets({ asset, asOf: input.asOf }))
        if (buckets !== undefined) {
          for (const bucket of buckets) {
            if (await deps.store.upsertLiquidationBucket({
              asset, bucketMs: cockpitBucketOf(bucket.bucketMs),
              longUsd: bucket.longUsd, shortUsd: bucket.shortUsd, collectedAt: input.asOf
            })) written += 1
          }
        }

        const orders = await withThrottle(input.minimumGapMs, () => deps.remote.liquidationOrders({ asset, asOf: input.asOf }))
        if (orders !== undefined) {
          const kept = orders
            .filter((order) => order.volUsd >= input.minimumLiquidationOrderUsd)
            .slice(0, cockpitAggregationPolicy.liquidationOrderTopCount)
          if (kept.length > 0 && await deps.store.upsertLiquidationOrderTop({
            asset, bucketMs, collectedAt: input.asOf,
            rows: kept.map((order) => ({
              price: order.price, qtyBase: order.qtyBase, volUsd: order.volUsd,
              side: order.side, cexname: order.cexname, createdAtMs: order.createdAtMs
            }))
          })) written += kept.length
        }

        const pain = await withThrottle(input.minimumGapMs, () => deps.remote.maxPain({ asset, asOf: input.asOf }))
        if (pain !== undefined && await deps.store.upsertMaxPain({
          asset, bucketMs, range: cockpitAggregationPolicy.maxPainRange,
          maxLongLevelUsd: pain.maxLongLevelUsd, maxLongPrice: pain.maxLongPrice,
          maxShortLevelUsd: pain.maxShortLevelUsd, maxShortPrice: pain.maxShortPrice,
          longRisk: pain.longRisk, shortRisk: pain.shortRisk, collectedAt: input.asOf
        })) written += 1

        const whales = await withThrottle(input.minimumGapMs, () => deps.remote.whale({ asset, asOf: input.asOf }))
        if (whales !== undefined && whales.length > 0) {
          const agg = aggregateWhales(whales, cockpitAggregationPolicy.whaleBandWidthByAsset[asset])
          if (agg.length > 0 && await deps.store.upsertWhaleAgg({
            asset, bucketMs, collectedAt: input.asOf,
            rows: agg.map((row) => ({
              direction: row.direction, priceBandLow: row.priceBandLow, positions: row.positions,
              sizeBase: row.sizeBase, positionUsd: row.positionUsd, marginUsd: row.marginUsd
            }))
          })) written += agg.length
          const top = [...whales]
            .sort((left, right) => right.positionUsd - left.positionUsd)
            .slice(0, cockpitAggregationPolicy.whaleTopCount)
          if (top.length > 0 && await deps.store.upsertWhaleTop({
            asset, bucketMs, collectedAt: input.asOf,
            rows: top.map((row) => ({
              userId: row.userId, direction: row.direction, entryPrice: row.entryPrice, leverage: row.leverage,
              liquidationPrice: row.liquidationPrice, sizeBase: row.sizeBase, positionUsd: row.positionUsd
            }))
          })) written += top.length
        }
      }

      if (written === 0) deps.log?.('warn', 'MI_COCKPIT_COLLECT_EMPTY', { asOf: input.asOf })
      return { written }
    }
  }
}

/**
 * 按「方向 × 价格档」聚合鲸鱼持仓：一档一行的用意是让界面按价格画分布，
 * 而不是把几百个仓位原样摊在图上。档宽按币给（BTC 300 / ETH 20）。
 */
export function aggregateWhales(positions: readonly WhalePosition[], bandWidth: number): readonly Readonly<{
  direction: 'long' | 'short'; priceBandLow: number; positions: number
  sizeBase: number; positionUsd: number; marginUsd: number
}>[] {
  if (!(bandWidth > 0)) return []
  const buckets = new Map<string, { direction: 'long' | 'short'; priceBandLow: number; positions: number; sizeBase: number; positionUsd: number; marginUsd: number }>()
  for (const position of positions) {
    if (!Number.isFinite(position.entryPrice) || position.entryPrice <= 0) continue
    const priceBandLow = Math.floor(position.entryPrice / bandWidth) * bandWidth
    const key = `${position.direction}:${String(priceBandLow)}`
    const current = buckets.get(key)
    if (current === undefined) {
      buckets.set(key, {
        direction: position.direction, priceBandLow, positions: 1,
        sizeBase: position.sizeBase, positionUsd: position.positionUsd, marginUsd: position.marginUsd
      })
      continue
    }
    current.positions += 1
    current.sizeBase += position.sizeBase
    current.positionUsd += position.positionUsd
    current.marginUsd += position.marginUsd
  }
  return Object.freeze([...buckets.values()]
    .sort((left, right) => right.positionUsd - left.positionUsd)
    .map((row) => Object.freeze(row)))
}
