import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import type { JobRuntime } from '@platform/jobs'
import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import {
  readDvol, readDvolSeries,
  type DvolIndex, type DvolReadResult, type DvolSeriesQueryInput, type DvolSeriesResult
} from '../volatility/dvolReading'
import { createOptionSkewRuntime, needsStartupCatchUp } from './optionSkewRuntime'
import { createDeribitOptionsClient } from '../option-skew/deribitOptionsClient'
import { createDeribitDvolClient } from '../option-skew/deribitDvolClient'
import { createDvolPointStore } from '../store/deribitDvolStore'
import { createOptionSkewPointStore, readFetchFailureCode, type OptionSkewStoreRead } from '../store/optionSkewPointStore'
import { EMPTY_OPTION_SKEW_STORE, OPTIONS_EXPIRY_DATABASE_UNAVAILABLE } from '../option-skew/optionSkewPolicy'
import { EMPTY_DVOL_STORE } from '../store/deribitDvolStore'
import {
  optionsExpirySnapshotPolicy,
  purgeOptionsExpiryDays,
  purgeOptionsExpirySnapshots,
  writeOptionsExpiryMonthSchedule,
  writeOptionsExpiryRound,
  writeOptionsExpirySnapshots
} from '@capabilities/event-watch'

/**
 * 期权偏斜采集的**唯一装配点**：创建存储与运行时，把读口接给公开查询、把探针接给「测试连接」。
 *
 * 三条纪律写在这里，别处不再各写一份：
 * - 先把磁盘读进内存再启动运行时：反过来会拿空状态覆盖已存的历史日；
 * - `fetch` 只走平台代理（`platformFetch`）——给全局 fetch 会绕开代理，在需要代理的机器上静默失败；
 * - 读口只在加载成功后接上：加载失败就是「读不到」，不是「没有」。
 */
export type OptionSkewWiring = Readonly<{
  /** 加载 + 启动排期 + 启动补跑都结束（含失败）。装配方不需要等它，用例靠它免去 sleep。 */
  ready: Promise<void>
  /**
   * 读者拨开关后调它：按源 profile 排期或撤期。加载完成前调用会被排队，不会丢。
   * `collectNow` 只在「拨开」那一侧传：拨开就先跑一轮（这一轮就是真探测）。
   */
  sync: (options?: Readonly<{ collectNow?: boolean }>) => void
}>

/** 运行时就绪后交给装配方的读口与探针（两个调用方共享同一份实例）。 */
export type OptionSkewReadyParts = Readonly<{
  readSnapshot: () => OptionSkewStoreRead
  /**
   * 最近一轮的失败码，**不筛种类**（连接、HTTP、形状都算）。
   *
   * 日历的到期规模要用它判「这一轮到底采没采到」：`readSnapshot().lastFailureCause` 只把两种
   * 连接类失败摊出来，形状失败在它那里是 `undefined`——于是上一轮的快照会被当成这一轮发出去。
   */
  readLastFailureCode: () => string | undefined
  /**
   * **链没抓到**的原因（到期规模只认这一个）：`lastFailureCode` 还包括「链抓到了但 25Δ 括号
   * 没凑出来」，拿它判采集失败会把有数的到期说成「暂时读不到」。
   */
  readLastFetchFailureCode: () => string | undefined
  /**
   * DVOL（Chief 2026-12-13）：BTC / ETH 各一条只读读数，形态同 VIX 那条。
   * 页面上 DVOL 那一格等这个口子有了再画。
   */
  readDvol: (index: DvolIndex) => DvolReadResult
  /** DVOL 日序列（B16）：库内每指数每天 1 点，按截止时刻取最近 N 天。 */
  readDvolSeries: (input: DvolSeriesQueryInput) => DvolSeriesResult
  /** 与 `OptionSkewRuntime['probe']` 同一形状（`failureCode` 是字符串码，由卡侧映射成句子）。 */
  probe: () => Promise<Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>>
}>

export type OptionSkewWiringDeps = {
  jobRuntime: JobRuntime
  platformFetch: typeof fetch
  dataDir: string
  /** 日历库：到期规模快照写它（R46 §5）。不传就不写（演示装配可以只要偏斜）。 */
  database?: DatabaseSync
  /**
   * 日历库的晚取口（统一 `CapabilityRuntimePorts` 路径）：每次写到期规模时现取。
   * 取不到是**显式 unavailable**（`calendar-database-unavailable`）——读口缺失不等于「不用写」。
   */
  expiryDatabase?: () => DatabaseSync | undefined
  /**
   * 产品日志。**「这一轮采到没采到、聚合出几行、写进去几行」只有接上它才看得见**：
   * 不接，运行时的每一句都进 `() => undefined`，采集就成了「跑完了、什么也没说」——
   * R46 写侧 2026-11-26 快照表 0 行、日志里一条都对不上，就是栽在这一句上。
   */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  isEnabled: () => Promise<boolean>
  /** 产品身份与作业 id 由装配方注入（能力包不写产品 id）。 */
  productId: string
  jobId: string
  onReady: (parts: OptionSkewReadyParts) => void
}

type ActiveOptionSkewWiring = {
  ready: Promise<void>
  sync: OptionSkewWiring['sync']
  parts?: OptionSkewReadyParts
}

/** 同一 (product, jobId, dataDir) 只保留一份运行时：平台装配与产品过渡装配同时调用时不双重注册。 */
const activeOptionSkewWirings = new Map<string, ActiveOptionSkewWiring>()

export function wireOptionSkew(deps: OptionSkewWiringDeps): OptionSkewWiring {
  const key = `${deps.productId}\u0000${deps.jobId}\u0000${deps.dataDir}`
  const existing = activeOptionSkewWirings.get(key)
  if (existing !== undefined) {
    const ready = existing.ready.then(() => {
      if (existing.parts !== undefined) deps.onReady(existing.parts)
    }).catch(() => undefined)
    return { ready, sync: existing.sync }
  }
  const record: ActiveOptionSkewWiring = { ready: Promise.resolve(), sync: () => undefined, parts: undefined }
  const wiring = wireOptionSkewOnce({
    ...deps,
    onReady: (parts) => {
      record.parts = parts
      deps.onReady(parts)
    }
  })
  record.ready = wiring.ready
  record.sync = wiring.sync
  activeOptionSkewWirings.set(key, record)
  return wiring
}

function wireOptionSkewOnce(deps: OptionSkewWiringDeps): OptionSkewWiring {
  const store = createOptionSkewPointStore({
    storage: createJsonFileStorage(join(deps.dataDir, 'option-skew-points.json'), EMPTY_OPTION_SKEW_STORE)
  })
  /** DVOL 日点单独一份文件：与偏斜各存各的，一条腿读坏不连累另一份。 */
  const dvolStore = createDvolPointStore({
    storage: createJsonFileStorage(join(deps.dataDir, 'deribit-dvol-points.json'), EMPTY_DVOL_STORE)
  })
  const resolveExpiryDatabase = (): DatabaseSync => {
    const database = deps.expiryDatabase !== undefined ? deps.expiryDatabase() : deps.database
    if (database === undefined) throw new Error(OPTIONS_EXPIRY_DATABASE_UNAVAILABLE)
    return database
  }
  const hasExpiryDatabase = deps.expiryDatabase !== undefined || deps.database !== undefined
  const runtime = createOptionSkewRuntime({
    jobRuntime: deps.jobRuntime,
    store,
    client: createDeribitOptionsClient({ fetch: (url, init) => deps.platformFetch(url, init) }),
    dvol: {
      client: createDeribitDvolClient({ fetch: (url, init) => deps.platformFetch(url, init) }),
      store: dvolStore
    },
    isEnabled: deps.isEnabled,
    productId: deps.productId,
    jobId: deps.jobId,
    ...(deps.log === undefined ? {} : {
      log: (entry) => deps.log?.(entry.level, 'option-skew.round', { message: entry.message })
    }),
    ...(hasExpiryDatabase ? {
      expirySnapshots: {
        write: (snapshots) => writeOptionsExpirySnapshots(resolveExpiryDatabase(), snapshots, optionsExpirySnapshotPolicy.sourceId),
        writeDays: (rows, round) => writeOptionsExpiryRound(resolveExpiryDatabase(), rows, round, optionsExpirySnapshotPolicy.sourceId),
        writeMonths: (months, observedAt) => writeOptionsExpiryMonthSchedule(resolveExpiryDatabase(), months, observedAt, optionsExpirySnapshotPolicy.sourceId),
        purge: (today) => {
          const database = resolveExpiryDatabase()
          return purgeOptionsExpirySnapshots(database, today) + purgeOptionsExpiryDays(database, today)
        }
      }
    } : {})
  })
  // 两份存储各自 load：DVOL 那份读坏了不影响偏斜启动（读取口回 unavailable，不回空序列）。
  const ready = Promise.all([store.load(), dvolStore.load().catch(() => undefined)])
    .then(async () => {
      deps.onReady({
        readSnapshot: () => store.readSnapshot(),
        readLastFailureCode: () => store.readState().lastFailureCode,
        readLastFetchFailureCode: () => readFetchFailureCode(store.readState()),
        readDvol: (index) => readDvol({ index, readLatest: (which) => dvolStore.readLatest(which) }),
        readDvolSeries: (input) => readDvolSeries({
          index: input.index,
          days: input.days,
          ...(input.asOf === undefined ? {} : { asOf: input.asOf }),
          readSeries: (which) => dvolStore.readSeries(which)
        }),
        probe: () => runtime.probe()
      })
      /* **排期只有一条路径**：`runtime.start()` 末尾自己会 `sync()` 一次（按已存开关排期，
         否则重启后源会显示「未注册自动任务」）。这里不再补一次——两条路径以后容易不一致。 */
      runtime.start()
      /* 启动补跑：读者已启用、今天还没有点，就别让他盯着空卡等满一小时。
         存储读不出来时**不补跑**：那种情况该显示「读不到」，补跑只会把一份读不懂的文件覆盖掉。 */
      let startupCatchUp = false
      try {
        startupCatchUp = needsStartupCatchUp({ state: store.readState(), nowMs: Date.now() })
        store.readSnapshot()
      } catch {
        startupCatchUp = false
      }
      if (startupCatchUp && (await deps.isEnabled())) {
        await deps.jobRuntime.enqueueManual(deps.jobId, { deferDuringStartupQuiet: true }).catch(() => undefined)
      }
    })
    .catch(() => undefined)
  return {
    ready,
    sync: (options?: Readonly<{ collectNow?: boolean }>) => {
      void ready.then(async () => {
        await runtime.sync()
        // 「拨开就采一轮」：一轮本身就是真探测，连不上时由运行时记下失败，界面如实显示需要代理。
        if (options?.collectNow === true && (await deps.isEnabled())) {
          await deps.jobRuntime.enqueueManual(deps.jobId)
        }
      })
    }
  }
}
