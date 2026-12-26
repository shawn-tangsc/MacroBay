/**
 * market-open 平台统一装配入口（Agent 框架）：
 * - 旧盘口快照运行态仍交给 `analysis/sessionOpenSnapshot`（旧档只读保留，不新起运行）；
 * - 新酉鸡判断记录 store（`market-open.sqlite`，`ports.dataDir`）与进程内读口 `marketOpenReadPorts`；
 * - 酉鸡监听作业（失效监听 + 盘中异动规则检测，1 分钟一拍、0 次模型调用）：自己注册 handler 并排期；
 * - store 打不开：fail-closed，读口回 `store-unconfigured`，不静默返回空集，不排监听作业。
 */
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { CryptoPerpPriceBasis, CryptoSpotPriceBasis } from '@capabilities/shared-contracts'

import { configureMarketOpenRuntime as configureLegacySessionOpenRuntime } from '../analysis/sessionOpenSnapshot'
import { configureMarketOpenReadPorts } from '../public-query/marketOpenReadPorts'
import {
  configureMarketOpenNotifications,
  notifyMarketOpenIntradayAlert,
  notifyMarketOpenVerdictInvalidated
} from '../notifications/verdictReadyNotifier'
import {
  createMarketOpenVerdictStore,
  marketOpenVerdictStorePolicy,
  type MarketOpenVerdictStore
} from '../store/marketOpenVerdictStore'
import {
  createVerdictWatcher,
  type ClosedPriceReading,
  type LivePriceReading,
  type VerdictWatchDeps,
  type VerdictWatchRunRow
} from '../jobs/verdictWatch'
import { marketOpenVerdictWatchJobDefinition } from '../jobs/verdictWatchJobDefinition'
import { readConfirmedWatchableReading } from '../jobs/watchableReadingReaders'
import { withPercentilePeriods } from '../jobs/percentilePeriods'
import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'
import type { InstrumentVerdict, VerdictInstrument } from '../contracts/verdictRecord'

export type MarketOpenAnalysisRepositoryPort = Readonly<{
  listRuns?: () => readonly Readonly<{
    id?: string
    eventGroupId?: string
    triggerEventKey?: string | null
    triggerKey?: string
    status: string
    queuedAt?: string
    failureCode?: string | null
    failureDetailCode?: string | null
  }>[]
  getEventGroup?: (id: string) => unknown
  appendEventGroup?: (group: unknown) => void
  getSnapshot?: (id: string) => Readonly<{ facts?: readonly unknown[] }> | undefined
}>

export type MarketOpenPlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'now' | 'readPorts' | 'dataDir'>
  & Partial<Pick<CapabilityRuntimePorts, 'log' | 'registerDisposer' | 'getTimeZone' | 'jobRuntime' | 'newId' | 'analysisCommands'>>
  & Readonly<{
    notifications?: Readonly<{ submit?: CapabilityRuntimePorts['notifications']['submit'] }>
    /** 槽位状态读口与监听对账读运行行 / 读冻结快照（窄测试替身可缺席）。 */
    analysisRepository?: MarketOpenAnalysisRepositoryPort
  }>

type AnalysisRuntimeLike = Readonly<{
  requestGroupCorrection?: (
    eventGroupId: string,
    triggerKey?: string,
    moduleId?: string,
    retryOfRunId?: string,
    triggeredEventKey?: string
  ) => Promise<{ eventGroupId: string; queued: true }>
}>

let verdictStore: MarketOpenVerdictStore | undefined
let configuredWatcher: ReturnType<typeof createVerdictWatcher> | undefined
let configuredJobRuntime: CapabilityRuntimePorts['jobRuntime'] | undefined
const registeredWatchJobRuntimes = new WeakSet<object>()

function cryptoBasisOf(instrument: VerdictInstrument, verdict: InstrumentVerdict): CryptoSpotPriceBasis | CryptoPerpPriceBasis | undefined {
  const symbol = verdict.priceBasis.symbol
  if (symbol !== 'BTCUSDT' && symbol !== 'ETHUSDT') return undefined
  if (verdict.priceBasis.quoteCurrency !== 'USDT') return undefined
  if (verdict.priceBasis.kind === 'perp') {
    if (verdict.priceBasis.sourceId !== 'binance-futures-positioning') return undefined
    return Object.freeze({
      market: 'crypto-perp' as const,
      instrument,
      sourceId: 'binance-futures-positioning' as const,
      venue: 'binance-usdm-futures' as const,
      symbol,
      quoteCurrency: 'USDT' as const,
      priceKind: 'mark-price' as const
    })
  }
  if (verdict.priceBasis.sourceId !== 'binance-spot-market') return undefined
  return Object.freeze({
    market: 'crypto-spot' as const,
    instrument,
    sourceId: 'binance-spot-market' as const,
    venue: 'binance-spot' as const,
    symbol,
    quoteCurrency: 'USDT' as const
  })
}

function readPortOf<T>(ports: MarketOpenPlatformRuntimePorts, capabilityId: string): T | undefined {
  try {
    return ports.readPorts.get<T>(capabilityId)
  } catch {
    return undefined
  }
}

function requestGroupCorrectionOf(
  ports: MarketOpenPlatformRuntimePorts
): VerdictWatchDeps['requestGroupCorrection'] {
  // 平台 AR 运行时在能力全部 configure 之后才登记（见 capabilityAssembly）：必须调用时晚取，不在装配时捕获。
  return (eventGroupId, triggerKey, moduleId, retryOfRunId, triggeredEventKey) => {
    const runtime = currentPlatformAnalysisRuntime<AnalysisRuntimeLike>()
    if (typeof runtime?.runtime.requestGroupCorrection === 'function') {
      return runtime.runtime.requestGroupCorrection(
        eventGroupId, triggerKey, moduleId, retryOfRunId, triggeredEventKey
      )
    }
    const fallback = ports.analysisCommands?.requestGroupCorrection
    if (fallback !== undefined) {
      return fallback(eventGroupId, triggerKey, moduleId, retryOfRunId)
    }
    return Promise.reject(new Error('market-open:analysis-commands-unavailable'))
  }
}

function watcherOf(ports: MarketOpenPlatformRuntimePorts, store: MarketOpenVerdictStore): ReturnType<typeof createVerdictWatcher> {
  const timeZone = (): string => {
    try {
      return ports.getTimeZone?.() ?? 'UTC'
    } catch {
      return 'UTC'
    }
  }
  return createVerdictWatcher({
    now: ports.now,
    timeZone,
    store,
    readClosedPrice: async (instrument, closeAt, verdict) => {
      const reads = readPortOf<Readonly<{
        readInstrumentPriceAt?: (input: Readonly<{ priceBasis: unknown; at: string; toleranceMs?: number }>) => Promise<unknown>
      }>>(ports, 'event-trade')
      const basis = cryptoBasisOf(instrument, verdict)
      if (reads?.readInstrumentPriceAt === undefined || basis === undefined) {
        return { ok: false, reason: 'not-wired' } satisfies ClosedPriceReading
      }
      try {
        const reading = await reads.readInstrumentPriceAt({ priceBasis: basis, at: closeAt, toleranceMs: 0 }) as Readonly<{
          ok?: boolean; price?: number; observedAt?: string; sourceId?: string; reason?: string
        }>
        if (reading.ok === true && typeof reading.price === 'number' && typeof reading.observedAt === 'string') {
          return {
            ok: true,
            price: reading.price,
            observedAt: reading.observedAt,
            ...(typeof reading.sourceId === 'string' ? { sourceId: reading.sourceId } : {})
          }
        }
        return { ok: false, reason: (reading.reason ?? 'not-wired') as never }
      } catch {
        return { ok: false, reason: 'provider-unavailable' }
      }
    },
    readLivePrice: async (instrument, verdict) => {
      const reads = readPortOf<Readonly<{
        readLiveInstrumentPrice?: (input: Readonly<{ priceBasis: unknown }>) => Promise<unknown>
      }>>(ports, 'event-trade')
      const basis = cryptoBasisOf(instrument, verdict)
      if (reads?.readLiveInstrumentPrice === undefined || basis === undefined) {
        return { ok: false, reason: 'not-wired' } satisfies LivePriceReading
      }
      try {
        const reading = await reads.readLiveInstrumentPrice({ priceBasis: basis }) as Readonly<{
          ok?: boolean; price?: number; observedAt?: string; reason?: string
        }>
        if (reading.ok === true && typeof reading.price === 'number') {
          return {
            ok: true,
            price: reading.price,
            ...(typeof reading.observedAt === 'string' ? { observedAt: reading.observedAt } : {})
          }
        }
        return { ok: false, reason: (reading.reason ?? 'not-wired') as never }
      } catch {
        return { ok: false, reason: 'provider-unavailable' }
      }
    },
    readMacroReleases: async (input) => {
      const watch = readPortOf<Readonly<{ queryMacroReleases?: (request: unknown) => Promise<unknown> }>>(ports, 'event-watch')
      if (watch?.queryMacroReleases === undefined) return undefined
      try {
        return await watch.queryMacroReleases(input)
      } catch {
        return undefined
      }
    },
    readPercentileExtras: async (input) => {
      const derivatives = readPortOf<Readonly<{
        funding?: Readonly<{ queryAnalysisExtras?: (request: Readonly<{ asOf: string }>) => Promise<unknown> }>
      }>>(ports, 'derivatives')
      const funding = derivatives?.funding
      const read = funding?.queryAnalysisExtras
      if (read === undefined || funding === undefined) return undefined
      try {
        const raw = await read.call(funding, input)
        return await withPercentilePeriods(ports.readPorts, input.asOf, raw)
      } catch {
        return undefined
      }
    },
    readLiquidationBars: async (input) => {
      const derivatives = readPortOf<Readonly<{
        readLiquidationBars?: (request: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) => Promise<unknown>
      }>>(ports, 'derivatives')
      const read = derivatives?.readLiquidationBars
      if (read === undefined || derivatives === undefined) return undefined
      try {
        return await read.call(derivatives, input)
      } catch {
        return undefined
      }
    },
    getSnapshot: (id) => ports.analysisRepository?.getSnapshot?.(id),
    readConfirmedReading: (reading, asOf) => readConfirmedWatchableReading(ports.readPorts, reading, asOf),
    repository: ports.analysisRepository === undefined
      ? undefined
      : {
        getEventGroup: (id) => ports.analysisRepository!.getEventGroup?.(id),
        appendEventGroup: (group) => { ports.analysisRepository!.appendEventGroup?.(group) },
        listRuns: () => (ports.analysisRepository!.listRuns?.() ?? []) as readonly VerdictWatchRunRow[]
      },
    requestGroupCorrection: requestGroupCorrectionOf(ports),
    notifyVerdictInvalidated: (input) => notifyMarketOpenVerdictInvalidated(input),
    notifyIntradayAlert: (input) => notifyMarketOpenIntradayAlert(input),
    log: ports.log
  })
}

export function configureMarketOpenRuntime(
  ports: MarketOpenPlatformRuntimePorts | undefined
): Readonly<{ dispose: () => void }> | undefined {
  configureLegacySessionOpenRuntime(ports === undefined ? undefined : { now: ports.now, readPorts: ports.readPorts })
  verdictStore?.close()
  verdictStore = undefined
  configuredWatcher = undefined
  if (ports === undefined) {
    configureMarketOpenReadPorts(undefined)
    configureMarketOpenNotifications(undefined)
    const runtime = configuredJobRuntime
    configuredJobRuntime = undefined
    try { runtime?.removeSchedule?.(marketOpenVerdictWatchJobDefinition().id) } catch { /* 已卸下 */ }
    return undefined
  }
  configureMarketOpenNotifications({
    ...(ports.notifications?.submit === undefined ? {} : { submit: ports.notifications.submit }),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  try {
    verdictStore = createMarketOpenVerdictStore(join(ports.dataDir, marketOpenVerdictStorePolicy.fileName))
    configureMarketOpenReadPorts({
      store: verdictStore,
      now: ports.now,
      ...(ports.getTimeZone === undefined ? {} : { timeZone: ports.getTimeZone }),
      // 分析仓是延迟代理：装配期读它的属性会抛 analysis-repository-unavailable。
      // 这里只透传引用，真正取 listRuns 留到读口/监听调用时。
      ...(ports.analysisRepository === undefined
        ? {}
        : { repository: ports.analysisRepository as never })
    })
    configuredWatcher = watcherOf(ports, verdictStore)
  } catch (error) {
    verdictStore = undefined
    configuredWatcher = undefined
    configureMarketOpenReadPorts(undefined)
    ports.log?.('warn', 'MARKET_OPEN_VERDICT_STORE_UNAVAILABLE', {
      reason: error instanceof Error ? error.message : String(error)
    })
  }

  // 监听作业：能力自己注册 handler + 排期（同 event-trade）；store 打不开就不排（fail-closed）。
  const jobRuntime = ports.jobRuntime
  if (configuredWatcher !== undefined && jobRuntime !== undefined
    && typeof jobRuntime.registerHandler === 'function' && typeof jobRuntime.setSchedule === 'function') {
    if (!registeredWatchJobRuntimes.has(jobRuntime as object)) {
      registeredWatchJobRuntimes.add(jobRuntime as object)
      jobRuntime.registerHandler(marketOpenVerdictWatchJobDefinition().handlerId, async () => {
        const watcher = configuredWatcher
        if (watcher === undefined) return
        try {
          const result = await watcher.runTick()
          if (result.invalidated.length > 0 || result.anomaliesInserted > 0 || result.reviewsCreated.length > 0 || result.reviewsMarkedFailed > 0) {
            ports.log?.('info', 'MARKET_OPEN_VERDICT_WATCH', { ...result })
          }
        } catch (error) {
          ports.log?.('warn', 'MARKET_OPEN_VERDICT_WATCH_FAILED', {
            message: error instanceof Error ? error.message : String(error)
          })
        }
      })
    }
    jobRuntime.setSchedule(marketOpenVerdictWatchJobDefinition())
    configuredJobRuntime = jobRuntime
  }

  const dispose = (): void => {
    configureMarketOpenReadPorts(undefined)
    configureMarketOpenNotifications(undefined)
    configuredWatcher = undefined
    verdictStore?.close()
    verdictStore = undefined
    const runtime = configuredJobRuntime
    configuredJobRuntime = undefined
    try { runtime?.removeSchedule?.(marketOpenVerdictWatchJobDefinition().id) } catch { /* 已卸下 */ }
  }
  ports.registerDisposer?.(dispose)
  return { dispose }
}

/** 只给用例：当前是否已接上判断记录 store。 */
export function marketOpenVerdictStoreConfigured(): boolean {
  return verdictStore !== undefined
}

/** 发布路径取当前装配好的判断记录 store；未装配返回 undefined（调用方具名失败，不静默）。 */
export function currentMarketOpenVerdictStore(): MarketOpenVerdictStore | undefined {
  return verdictStore
}
