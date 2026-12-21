/**
 * sentiment 的运行时装配入口（manifest `runtime.configure` 指向本能力根入口的同名导出）。
 *
 * 旧产品 `bootstrap` 里只留给它两件事：期权偏斜采集运行时的创建、以及「数据库来自
 * event-watch 日历后端」的晚取。现在本能力自己按统一 `CapabilityRuntimePorts` 建：
 * - `jobRuntime` / `platformFetch` / `dataDir` / `productId` / `log` 全走平台端口；
 * - 源开关从 `ports.readPorts.get('intelligence').sourceProfileStore` 现读；
 * - 到期规模的日历库在**每次写入时**从 `ports.readPorts.get('event-watch')?.calendarBackend()?.database`
 *   现取，取不到由写侧显式回 `calendar-database-unavailable`，不静默跳过；
 * - 情绪公开读口（合并卡四读与恐贪查询）也在本入口按 `intelligence` / `market-watch` 统一读口绑定。
 *
 * 与产品旧装配的关系：`wireOptionSkew` 按 (product, jobId, dataDir) 幂等；产品 bootstrap
 * 在删除前仍调用同一份运行时（拿到同一实例，不重复注册 job handler）。源开关变化与连接探针的
 * 导出留给统一 data-sources/平台装配收口。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import { marketWatchMacroMarket } from '@capabilities/market-watch'

import {
  configureSentimentRuntime as configureSentimentRuntimeCore,
  type SentimentRuntimePorts
} from '../analysis/fearGreedSnapshot'
import { wireOptionSkew, type OptionSkewReadyParts, type OptionSkewWiring } from '../jobs/optionSkewWiring'
import { OPTION_SKEW_COLLECT_JOB_ID } from '../option-skew/optionSkewJobId'
import { optionSkewPolicy } from '../option-skew/optionSkewPolicy'
import type { FearGreedPipeline } from '../public-query/fearGreedDailyPoints'
import {
  configureSentimentReadPorts,
  setConfiguredSentimentBtcDayCloseReader,
  setConfiguredSentimentDvolReader,
  setConfiguredSentimentOptionSkewReader,
  setConfiguredSentimentVixRecentReader
} from '../public-query/sentimentReadPorts'

export type SentimentPlatformRuntimePorts = SentimentRuntimePorts
  & Partial<Pick<CapabilityRuntimePorts, 'dataDir' | 'jobRuntime' | 'platformFetch' | 'log' | 'registerDisposer'>>

export type SentimentRuntimeLifecycle = Readonly<{
  start: () => Promise<void>
  dispose: () => void
}>

type IntelligenceReadPortShape = Readonly<{
  listItems?: () => readonly unknown[]
  listMetricEvents?: () => readonly unknown[]
  sourceProfileStore?: Readonly<{
    resolveProfile: (sourceId: string) => Promise<Readonly<{ enabled?: boolean }>>
  }>
}>

type EventWatchReadPortShape = Readonly<{
  calendarBackend?: () => Readonly<{ database?: DatabaseSync }> | undefined
}>

type MarketWatchReadPortShape = Readonly<{
  readBtcDayClose?: (
    day: string,
    asOfMs: number
  ) => Readonly<{ value: number; observedAt: string }> | undefined
}>

type OptionSkewProbe = OptionSkewReadyParts['probe']

let configuredLifecycle: SentimentRuntimeLifecycle | undefined
let configuredOptionSkew: OptionSkewWiring | undefined
let configuredOptionSkewProbe: OptionSkewProbe | undefined

/** 当前期权偏斜采集器的连接探针（数据源设置页「测试连接」用；连上后由统一装配接给源服务）。 */
export function sentimentOptionSkewProbe(): OptionSkewProbe | undefined {
  return configuredOptionSkewProbe
}

/**
 * 源开关变化的通知口（统一 data-sources 的源开关回调接这一处）：
 * `deribit-options` 一拨就排期/撤期，并在打开时立刻跑一轮（这一轮就是真探测）。
 */
export function sentimentOnSourceEnabledChanged(sourceId: string): void {
  if (sourceId !== optionSkewPolicy.sourceId) return
  configuredOptionSkew?.sync({ collectNow: true })
}

/** 平台装配按统一 `CapabilityRuntimePorts` 调用；传 `undefined` 只供用例清理。 */
export function configureSentimentRuntime(
  ports: SentimentPlatformRuntimePorts | undefined
): SentimentRuntimeLifecycle | undefined {
  configuredLifecycle?.dispose()
  configuredLifecycle = undefined
  if (ports === undefined) {
    configureSentimentRuntimeCore(undefined)
    configureSentimentReadPorts(undefined)
    configuredOptionSkew = undefined
    configuredOptionSkewProbe = undefined
    setConfiguredSentimentOptionSkewReader(undefined)
    setConfiguredSentimentDvolReader(undefined)
    setConfiguredSentimentBtcDayCloseReader(undefined)
    setConfiguredSentimentVixRecentReader(undefined)
    return undefined
  }

  configureSentimentRuntimeCore(ports)
  const intelligence = (): IntelligenceReadPortShape | undefined =>
    ports.readPorts.get<IntelligenceReadPortShape>('intelligence')
  const requireIntelligence = (): IntelligenceReadPortShape => {
    const port = intelligence()
    if (port === undefined || typeof port.listItems !== 'function' || typeof port.listMetricEvents !== 'function') {
      throw new Error('sentiment-intelligence-read-port-missing')
    }
    return port
  }
  const pipeline: FearGreedPipeline = {
    listItems: () => requireIntelligence().listItems!(),
    listMetricEvents: () => requireIntelligence().listMetricEvents!()
  }
  configureSentimentReadPorts({
    pipeline,
    readSkewReadiness: () => getIntelligenceSourceDefinition(optionSkewPolicy.sourceId)?.readiness
  })

  if (
    ports.productId === undefined
    || ports.dataDir === undefined
    || ports.jobRuntime === undefined
    || ports.platformFetch === undefined
  ) {
    return undefined
  }

  let started = false
  let disposed = false
  const start = async (): Promise<void> => {
    if (started || disposed) return
    started = true
    const wiring = wireOptionSkew({
      jobRuntime: ports.jobRuntime!,
      platformFetch: ports.platformFetch!,
      productId: ports.productId!,
      jobId: OPTION_SKEW_COLLECT_JOB_ID,
      dataDir: ports.dataDir!,
      expiryDatabase: () =>
        ports.readPorts.get<EventWatchReadPortShape>('event-watch')?.calendarBackend?.()?.database,
      ...(ports.log === undefined ? {} : { log: ports.log }),
      isEnabled: async () => {
        const profileStore = intelligence()?.sourceProfileStore
        if (profileStore === undefined) return false
        return (await profileStore.resolveProfile(optionSkewPolicy.sourceId))?.enabled === true
      },
      onReady: (parts) => {
        configuredOptionSkewProbe = parts.probe
        setConfiguredSentimentOptionSkewReader(() => parts.readSnapshot())
        setConfiguredSentimentDvolReader(parts.readDvol)
        setConfiguredSentimentBtcDayCloseReader((day, asOfMs) =>
          ports.readPorts.get<MarketWatchReadPortShape>('market-watch')?.readBtcDayClose?.(day, asOfMs))
      }
    })
    configuredOptionSkew = wiring
    setConfiguredSentimentVixRecentReader(() => {
      const store = marketWatchMacroMarket()?.store
      if (store === undefined) throw new Error('vix-series-store-unavailable')
      return [...store.series('vix', Date.now() - 60 * 86_400_000, Date.now())].reverse()
    })
    await wiring.ready
  }
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    configuredOptionSkew = undefined
    configuredOptionSkewProbe = undefined
    setConfiguredSentimentOptionSkewReader(undefined)
    setConfiguredSentimentDvolReader(undefined)
    setConfiguredSentimentBtcDayCloseReader(undefined)
    setConfiguredSentimentVixRecentReader(undefined)
    if (started) {
      try {
        ports.jobRuntime?.removeSchedule(OPTION_SKEW_COLLECT_JOB_ID)
      } catch {
        // shutdown path: the job runtime may already be stopping.
      }
    }
    if (configuredLifecycle === lifecycle) configuredLifecycle = undefined
  }
  const lifecycle: SentimentRuntimeLifecycle = Object.freeze({ start, dispose })
  configuredLifecycle = lifecycle
  const unregister = ports.registerDisposer?.(async () => { dispose() })
  void unregister
  return lifecycle
}
