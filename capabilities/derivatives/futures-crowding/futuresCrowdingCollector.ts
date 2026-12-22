import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import type { FootprintAsset } from '../contracts/footprintDensity'
import type { createFuturesCrowdingRead } from './futuresCrowdingRead'
import { FUTURES_CROWDING_CADENCE_MS } from '../contracts/futuresCrowdingReadPath'
import { longShortRatioPolicy } from '../contracts/longShortRatio'
import { DERIVATIVES_PRODUCT_ID, FUTURES_CROWDING_JOB_IDS } from '../contracts/derivativesIdentity'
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
  productId: DERIVATIVES_PRODUCT_ID,
  /**
   * 节奏按数据变化速度分开（2026-12-07 用户「额度就别浪费」）：
   * 多空比 1 小时一个点 → 每小时；足迹图与清算地图是滚动 7 天快照，每小时只新增 1/168 →
   * 每 4 小时。平均 `6 + 2/4 + 2/4 ≈ 7 次/小时`，最坏一轮 10 次只在三种都到点时发生。
   */
  intervalMs: FUTURES_CROWDING_CADENCE_MS.ratio,
  /** id 跟仓里惯例走产品前缀：boot 级 handler 表面守卫按这个集合逐字比。 */
  jobs: FUTURES_CROWDING_JOB_IDS
})

type Kind = keyof typeof futuresCrowdingCollectionPolicy.jobs

export type FuturesCrowdingCollector = Readonly<{
  /** 一轮采集；`kind` 决定拉哪一项。返回写了几桶（0 = 这一项没读到或没启用）。 */
  run: (kind: Kind, nowMs?: number) => Promise<number>
  /** 按读者的开关挂/摘三个作业定义；handler 自己也会再查一次启用。 */
  sync: () => Promise<void>
}>

const ASSETS = futuresCrowdingStoragePolicy.assets

/**
 * 驾驶舱六张表的写入（2026-12-08）。**并进既有 4 小时那一轮**（`liquidation` 那个作业），
 * 不新开作业：净头寸 v2、爆仓额、爆仓单 Top、最大痛点、鲸鱼 agg、鲸鱼 Top。
 *
 * 三条纪律：
 * - **串行**且每次请求间隔 ≥8 秒（源限 10 次/60 秒，7 秒实测仍会撞）；
 * - 遇 429 **退避重试一次**（15s → 30s），仍失败就记缺口，不硬刷；
 * - `volUsd` 门槛与鲸鱼预算写在调用点（100000 / 1 MB），不做成配置。
 *
 * **写脚本的坑（2026-12-08 实测）**：离线跑采集脚本时必须先 `markTempDirectoryVerified()`，
 * 否则 `openSqliteDatabase` 抛 `sqlite-temp-directory-not-verified`，而 store 会把异常吞成
 * 「不可用的替身」——表面上一切正常，实际六张表一行没写。第一次跑就是这样全 false 的。
 */
export const cockpitCollectionPolicy = Object.freeze({
  /** 源限 10 次/60 秒；8 秒留余量。 */
  minimumGapMs: 8_000,
  /** 429 后的退避序列（毫秒），只重试一次。 */
  backoffMs: Object.freeze([15_000, 30_000] as const),
  /** 爆仓单最小美元门槛：常量，不做设置项。 */
  minimumLiquidationOrderUsd: 100_000,
  /** 鲸鱼全量一次约 521 KB：预算写在这里，依据 2026-12-08 实测。 */
  whaleMaximumBodyBytes: 1024 * 1024
})

export function createFuturesCrowdingCollector(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  read: ReturnType<typeof createFuturesCrowdingRead>
  store: Pick<FuturesCrowdingStore, 'upsertRatio' | 'upsertFootprint' | 'upsertLiquidation'>
  /** 这一项在设置里开没开（源级开关）。关掉就一轮都不跑。 */
  isEnabled: (kind: Kind) => Promise<boolean>
  now?: () => number
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
  /** 驾驶舱六张表：与上面三项并进同一轮（4 小时）。不注入就只采前三项。 */
  cockpit?: Readonly<{
    collect: (input: Readonly<{ asOf: string; minimumGapMs: number; minimumLiquidationOrderUsd: number; whaleMaximumBodyBytes: number }>) => Promise<Readonly<{ written: number }>>
  }>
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
        // 三条必须在**同一个时间戳**上都有点才是完整桶：各自取末点会把不同时刻的值拼成一桶，
        // 缺的那条更不许用 0 顶上（0 进了库会被 IPC 判成非法点，整张多空比显示读取失败）。
        const positions = new Map(result.points.topPositions.map((point) => [point.observedAt, point.ratio]))
        const accounts = new Map(result.points.topAccounts.map((point) => [point.observedAt, point.ratio]))
        const all = new Map(result.points.allAccounts.map((point) => [point.observedAt, point.ratio]))
        const commonTimes = result.points.topPositions
          .map((point) => point.observedAt)
          .filter((at) => accounts.has(at) && all.has(at))
        const latestAt = commonTimes.at(-1)
        if (latestAt === undefined) continue
        const topPositions = positions.get(latestAt)!
        const topAccounts = accounts.get(latestAt)!
        const allAccounts = all.get(latestAt)!
        if (![topPositions, topAccounts, allAccounts]
          .every((value) => Number.isFinite(value) && value > 0 && value < longShortRatioPolicy.maximumRatio)) continue
        // 多空比的桶是**源点时间戳**（整点值），不是采集时刻。
        const written_ = await deps.store.upsertRatio({
          asset,
          bucket: {
            bucketMs: Date.parse(latestAt),
            topPositions, topAccounts, allAccounts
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
    // 驾驶舱六张表也在这一轮写：同一个 4 小时作业，不另开。
    if (deps.cockpit !== undefined) {
      const cockpit = await deps.cockpit.collect({
        asOf: stamp,
        minimumGapMs: cockpitCollectionPolicy.minimumGapMs,
        minimumLiquidationOrderUsd: cockpitCollectionPolicy.minimumLiquidationOrderUsd,
        whaleMaximumBodyBytes: cockpitCollectionPolicy.whaleMaximumBodyBytes
      })
      deps.log?.('info', 'MI_COCKPIT_COLLECTED', { buckets: cockpit.written })
    }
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
        owner: 'capability',
        capabilityId: 'derivatives',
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
