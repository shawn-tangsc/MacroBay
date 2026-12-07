import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import type { FootprintAsset } from '../../../contracts/footprintDensity'
import type { createFuturesCrowdingRead } from '../futures-crowding/futuresCrowdingRead'
import { FUTURES_CROWDING_CADENCE_MS } from '../../../contracts/futuresCrowdingReadPath'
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
  /**
   * 节奏按数据变化速度分开（2026-12-07 用户「额度就别浪费」）：
   * 多空比 1 小时一个点 → 每小时；足迹图与清算地图是滚动 7 天快照，每小时只新增 1/168 →
   * 每 4 小时。平均 `6 + 2/4 + 2/4 ≈ 7 次/小时`，最坏一轮 10 次只在三种都到点时发生。
   */
  intervalMs: FUTURES_CROWDING_CADENCE_MS.ratio,
  /** id 跟仓里惯例走 `market-intelligence.` 前缀：boot 级 handler 表面守卫按这个集合逐字比。 */
  jobs: Object.freeze({
    ratio: 'market-intelligence.collect-futures-crowding-ratio',
    footprint: 'market-intelligence.collect-futures-crowding-footprint',
    liquidation: 'market-intelligence.collect-futures-crowding-liquidation'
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
  async function run(kind: Kind, nowMs?: number): Promise<number> {
    // handler 自己再查一次：作业挂着但读者刚关掉开关时，不该再花一次额度。
    if (!(await deps.isEnabled(kind))) return 0
    const at = nowMs ?? now()
    const stamp = asOf(at)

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
        // 多空比的桶是**源点时间戳**（整点值），不是采集时刻。
        const written_ = await deps.store.upsertRatio({
          asset,
          bucket: {
            bucketMs: Date.parse(top.observedAt),
            topPositions: top.ratio, topAccounts: accounts.ratio, allAccounts: all.ratio
          },
          collectedAt: stamp
        })
        if (written_) written += 1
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
        // 滚动 7 天全量快照：带窗口起止，同采集桶覆盖。
        const written_ = await deps.store.upsertFootprint({
          asset,
          windowStartMs: Date.parse(stamp) - result.windowMs,
          windowEndMs: Date.parse(stamp),
          barMs: result.barMs,
          bars: result.bars,
          collectedAt: stamp,
          bands: bands.map((band) => ({
            lowPrice: band.lowPrice, highPrice: band.highPrice,
            buyBase: band.buyVolume, sellBase: band.sellVolume
          }))
        })
        if (written_) written += 1
      }
      return written
    }

    let written = 0
    for (const asset of ASSETS) {
      const result = await deps.read.liquidationMap({ asOf: stamp, asset })
      if (result.state !== 'available') continue
      const written_ = await deps.store.upsertLiquidation({
        asset,
        windowStartMs: Date.parse(stamp) - 7 * 24 * 3_600_000,
        windowEndMs: Date.parse(stamp),
        // 整行只有一个 as-of：现价与区间都取这一份快照自己的。
        lastPrice: result.lastPrice, rangeLow: result.rangeLow, rangeHigh: result.rangeHigh,
        collectedAt: stamp,
        levels: result.levels.map((level) => ({ price: level.price, notionalUsd: level.notionalUsd }))
      })
      if (written_) written += 1
    }
    return written
  }

  async function sync(): Promise<void> {
    const definitions = Object.entries(futuresCrowdingCollectionPolicy.jobs) as [Kind, string][]
    // 先把三个 handler 全部登记完（同步完成），再异步查开关——否则第一个 await 之后
    // 后面的登记落在微任务里，boot 级 handler 表面守卫看不到它们。
    for (const [kind, jobId] of definitions) {
      deps.jobRuntime.registerHandler(jobId, async () => {
        const written = await run(kind)
        deps.log?.('info', 'MI_FUTURES_CROWDING_COLLECTED', { kind, buckets: written })
      })
    }
    for (const [kind, jobId] of definitions) {
      const enabled = await deps.isEnabled(kind)
      if (!enabled) {
        // 关掉就一个定义都不留：空转的作业只会在日志里制造噪音。
        await deps.jobRuntime.removeSchedule(jobId)
        continue
      }
      /**
       * `audience` 是 `ScheduledJobDefinition` 上的必填闭集（`'user' | 'internal'`），这里用类型标注而
       * 不是 `as never`：运行时会同步拒收非法值，编译期就该先拒一次。取 `'user'` 是因为三项都跟着
       * 源开关走、列在读者的定时任务表里——`'internal'` 留给读者既配不了也停不了的维护作业。
       */
      const definition: ScheduledJobDefinition = {
        id: jobId,
        owner: 'product',
        productId: futuresCrowdingCollectionPolicy.productId,
        handlerId: jobId,
        title: `Collect futures crowding: ${kind}`,
        audience: 'user',
        trigger: { kind: 'interval', intervalMs: FUTURES_CROWDING_CADENCE_MS[kind], anchor: 'lastComplete' },
        payload: {}
      }
      try {
        await deps.jobRuntime.setSchedule(definition)
      } catch (error) {
        // 一条定义被运行时拒收（audience 不在闭集、定义形状变了）不许拖垮整条 sync：另外两条仍要
        // 挂上，这一条按**定义 id**具名记下来——否则日志里只剩一句「sync 失败」，分不清是哪一条、
        // 哪种原因。启动期这段是 fire-and-forget（`void sync()`），抛出去就是未捕获的 Promise 拒绝。
        deps.log?.('warn', 'MI_FUTURES_CROWDING_SCHEDULE_FAILED', {
          definitionId: jobId,
          reason: String(error).slice(0, 200)
        })
      }
    }
  }

  return Object.freeze({ run, sync })
}
