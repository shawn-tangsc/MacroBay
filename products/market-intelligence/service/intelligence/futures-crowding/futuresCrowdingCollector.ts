import type { JobRuntime } from '@platform/jobs'

import type { FootprintAsset } from '../../../contracts/footprintDensity'
import type { createFuturesCrowdingRead } from '../futures-crowding/futuresCrowdingRead'
import { futuresCrowdingStoragePolicy, type FuturesCrowdingStore } from '../store/futuresCrowdingStore'

/**
 * 合约拥挤度的每小时采集（2026-12-07，用户拍板落库）。
 *
 * 三个能力各一个作业定义（多空比 / 足迹图 / 清算地图），关掉哪个就 removeSchedule，不留一个
 * 「常驻注册、靠 handler 里 if 过滤」的空转作业。handler 每轮先查启用，再花额度。
 *
 * 一轮请求：多空比两个资产各 3 次 + 足迹图 2 次 + 清算地图两个资产各 1 次 = 10 次/小时，
 * 而源限 10 次/60 秒 —— 落库之后额度从「每次打开面板」变成「每小时一次」，不再是读者的动作
 * 就能打穿的东西。
 */
export const futuresCrowdingCollectionPolicy = Object.freeze({
  productId: 'market-intelligence',
  intervalMs: 60 * 60 * 1_000,
  jobs: Object.freeze({
    ratio: 'mi-futures-crowding-ratio',
    footprint: 'mi-futures-crowding-footprint',
    liquidation: 'mi-futures-crowding-liquidation'
  })
})

type Kind = keyof typeof futuresCrowdingCollectionPolicy.jobs

export type FuturesCrowdingCollector = Readonly<{
  /** 一轮采集；`kind` 决定拉哪一项。返回写了几桶（0 = 这一项没读到或没启用）。 */
  run: (kind: Kind, nowMs?: number) => Promise<number>
  /** 按读者的开关挂/摘三个作业定义；handler 自己也会再查一次启用。 */
  sync: () => Promise<void>
}>

const ASSETS = futuresCrowdingStoragePolicy.assets

export function createFuturesCrowdingCollector(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  read: ReturnType<typeof createFuturesCrowdingRead>
  store: Pick<FuturesCrowdingStore, 'upsertRatio' | 'upsertFootprint' | 'upsertLiquidation'>
  /** 这一项在设置里开没开（源级开关）。关掉就一轮都不跑。 */
  isEnabled: (kind: Kind) => Promise<boolean>
  now?: () => number
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
}>): FuturesCrowdingCollector {
  const now = deps.now ?? Date.now
  const asOf = (ms: number): string => new Date(ms).toISOString()
  const bucketOf = (ms: number): number => Math.floor(ms / futuresCrowdingCollectionPolicy.intervalMs) * futuresCrowdingCollectionPolicy.intervalMs

  async function run(kind: Kind, nowMs?: number): Promise<number> {
    // handler 自己再查一次：作业挂着但读者刚关掉开关时，不该再花一次额度。
    if (!(await deps.isEnabled(kind))) return 0
    const at = nowMs ?? now()
    const stamp = asOf(at)
    const bucketMs = bucketOf(at)
    if (kind === 'ratio') {
      let written = 0
      for (const asset of ASSETS) {
        const result = await deps.read.ratios({ asOf: stamp, asset })
        if (result.state !== 'available') continue
        const latestOf = (series: 'topPositions' | 'topAccounts' | 'allAccounts'): { ratio: number; observedAt: string } | undefined =>
          result.points[series].at(-1)
        const top = latestOf('topPositions')
        const accounts = latestOf('topAccounts')
        const all = latestOf('allAccounts')
        // 三条必须同一次读数：缺一条就是这份桶不完整，宁可这一轮不写。
        if (top === undefined || accounts === undefined || all === undefined) continue
        const outcome = await deps.store.upsertRatio({
          asset,
          bucket: {
            bucketMs, observedAt: top.observedAt,
            topPositions: top.ratio, topAccounts: accounts.ratio, allAccounts: all.ratio
          },
          collectedAt: stamp
        })
        if (outcome === 'updated') written += 1
      }
      return written
    }

    if (kind === 'footprint') {
      // 一次读就带回两个资产（端点按交易对各拉一次，合成一份 DTO）。
      const result = await deps.read.footprint({ asOf: stamp, asset: 'btc' })
      if (result.state !== 'available') return 0
      let written = 0
      for (const asset of ASSETS) {
        const bands = result.bands[asset as FootprintAsset]
        if (bands.length === 0) continue
        const outcome = await deps.store.upsertFootprint({
          asset,
          bucket: {
            bucketMs, collectedAt: stamp,
            bands: bands.map((band) => ({
              lowPrice: band.lowPrice, highPrice: band.highPrice,
              buyBase: band.buyVolume, sellBase: band.sellVolume
            }))
          }
        })
        if (outcome === 'updated') written += 1
      }
      return written
    }

    let written = 0
    for (const asset of ASSETS) {
      const result = await deps.read.liquidationMap({ asOf: stamp, asset })
      if (result.state !== 'available') continue
      const outcome = await deps.store.upsertLiquidation({
        asset,
        bucket: {
          bucketMs, collectedAt: stamp, unit: 'usd', estimated: true,
          levels: result.levels.map((level) => ({ price: level.price, notionalUsd: level.notionalUsd }))
        }
      })
      if (outcome === 'updated') written += 1
    }
    return written
  }

  async function sync(): Promise<void> {
    for (const [kind, jobId] of Object.entries(futuresCrowdingCollectionPolicy.jobs) as [Kind, string][]) {
      deps.jobRuntime.registerHandler(jobId, async () => {
        const written = await run(kind)
        deps.log?.('info', 'MI_FUTURES_CROWDING_COLLECTED', { kind, buckets: written })
      })
      const enabled = await deps.isEnabled(kind)
      if (!enabled) {
        // 关掉就一个定义都不留：空转的作业只会在日志里制造噪音。
        await deps.jobRuntime.removeSchedule(jobId)
        continue
      }
      await deps.jobRuntime.setSchedule({
        id: jobId,
        owner: 'product',
        productId: futuresCrowdingCollectionPolicy.productId,
        handlerId: jobId,
        title: `Collect futures crowding: ${kind}`,
        audience: 'system',
        trigger: { kind: 'interval', intervalMs: futuresCrowdingCollectionPolicy.intervalMs, anchor: 'lastComplete' },
        payload: {}
      } as never)
    }
  }

  return Object.freeze({ run, sync })
}
