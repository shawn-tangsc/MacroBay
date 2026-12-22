/**
 * macro-research 统一运行时的剩余装配：政策路径采集与查询、三条 IPC（宏观序列读数 / 利率快照 /
 * 政策路径）、`macroResearchReadPorts` 绑定与辰龙殿写点。
 *
 * 日历库与政策路径存储归 event-watch 后端（同一个 SQLite 句柄），这里经
 * `ports.readPorts.get('event-watch').calendarBackend()` 取用；跨能力数据同样只走读口。
 * 平台装配里 event-watch 的 `start()` 先于本能力，因此真正的构建放在返回的 `start()` 中。
 */
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import { randomUUID } from 'node:crypto'
import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'
import { marketWatchMacroMarket } from '@capabilities/market-watch'
import type { MetricIntelligenceEvent } from '@capabilities/intelligence'
import type { EventWatchCalendarBackendHandle } from '@capabilities/event-watch'
import { createMacroHistoryAsOfQuery } from '@capabilities/briefing/read/macroHistoryAsOf'

import { createPolicyPathQueryService, type PolicyPathQueryService } from '../policy-path/policyPathQueryService'
import { createPolicyPathRuntime, type PolicyPathRuntime } from '../policy-path/policyPathRuntime'
import { readPublishedTargetRange } from '../policy-path/readPublishedTargetRange'
import { createPolicyPathContextRead } from '../policy-path/policyPathContextRead'
import { createManualMacroReadsFor, type ManualMacroReads } from '../jobs/manualMacroRead'
import { registerMacroMarketIpc } from '../ipc/registerMacroMarketIpc'
import { registerMacroRatesIpc } from '../ipc/registerMacroRatesIpc'
import { registerPolicyPathIpc } from '../ipc/registerPolicyPathIpc'
import { createMacroRatesSnapshotQuery } from '../macro-rates/macroRatesSnapshotQuery'
import {
  setMacroResearchHistoryAsOfQuery,
  setMacroResearchMarketSnapshotQuery,
  setMacroResearchPolicyPathQuery,
  setMacroResearchPolicyPathQueryReader,
  setMacroResearchRatesSnapshotQuery,
  configureMacroResearchSourceWatchPort
} from '../public-query/macroResearchReadPorts'
import { macroResearchReadPorts } from '../public-query/macroResearchReadPorts'
import { setMacroRatesSnapshotToolReader } from '../tools/macroRatesSnapshotTool'
import { recordDragonHallEntry } from './dragonHallEntry'
import type { MacroSnapshotQuery } from '../public-query/macroReadPort'
import { setMacroResearchManualMacroReads } from '../ipc/configureMacroResearchIpc'

/** 本模块实际用到的统一端口字段。 */
export type MacroResearchRuntimePlatformPorts = Readonly<{
  productId?: CapabilityRuntimePorts['productId']
  dataDir?: CapabilityRuntimePorts['dataDir']
  now?: CapabilityRuntimePorts['now']
  newId?: CapabilityRuntimePorts['newId']
  jobRuntime?: CapabilityRuntimePorts['jobRuntime']
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  platformFetch?: CapabilityRuntimePorts['platformFetch']
  readPorts?: CapabilityRuntimePorts['readPorts']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  analysisCommands?: CapabilityRuntimePorts['analysisCommands']
  notifications?: CapabilityRuntimePorts['notifications']
  log?: CapabilityRuntimePorts['log']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
}>

export type MacroResearchRuntimeLifecycle = Readonly<{ start: () => void; dispose: () => void }>

let configuredPolicyPathRuntime: PolicyPathRuntime | undefined
let configuredDragonHallWriter: ReturnType<typeof asHallWriter> | undefined

function asHallWriter() {
  return undefined as unknown as Parameters<typeof recordDragonHallEntry>[0]['writer']
}

type AnalysisRuntimeCommands = Readonly<{
  requestGroupCorrection?: (
    eventGroupId: string,
    triggerKey?: string,
    moduleId?: string,
    retryOfRunId?: string
  ) => Promise<{ eventGroupId: string; queued: true; preparing?: true }>
  sendConclusion?: (input: Readonly<{ analysisRunId: string }>) => Promise<unknown>
}>

/** 平台 AR 运行时由统一装配在能力 configure 完成后登记；手工宏观命令按调用时刻晚取。 */
function currentAnalysisRuntimeCommands(): AnalysisRuntimeCommands | undefined {
  return currentPlatformAnalysisRuntime<AnalysisRuntimeCommands>()?.runtime
}

type MacroResearchManualReadPort = Readonly<{
  queryMacroRatesSnapshot?: () => unknown
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{ state: string }>>
}>

function macroResearchManualReadPortOf(
  ports: MacroResearchRuntimePlatformPorts
): MacroResearchManualReadPort {
  return ports.readPorts?.get<MacroResearchManualReadPort>('macro-research') ?? {
    queryMacroRatesSnapshot: () => macroResearchReadPorts.queryMacroRatesSnapshot(),
    queryPolicyPath: (input) => macroResearchReadPorts.queryPolicyPath(input)
  }
}

function buildManualMacroReads(ports: MacroResearchRuntimePlatformPorts): ManualMacroReads {
  const now = ports.now ?? (() => new Date().toISOString())
  const idFactory = ports.newId ?? (() => randomUUID())
  const repository = ports.analysisRepository as unknown as Parameters<
    typeof createManualMacroReadsFor
  >[0]['runtime']['repository']
  return createManualMacroReadsFor({
    runtime: {
      repository: repository ?? (new Proxy({}, {
        get: () => () => { throw new Error('analysis-repository-unavailable') }
      }) as never),
      requestGroupCorrection: (eventGroupId, triggerKey, moduleId) => {
        const command = ports.analysisCommands?.requestGroupCorrection
        if (command !== undefined) return command(eventGroupId, triggerKey, moduleId)
        const fromRuntime = currentAnalysisRuntimeCommands()?.requestGroupCorrection
        if (fromRuntime === undefined) {
          return Promise.reject(new Error('macro-research:analysis-commands-unavailable'))
        }
        return fromRuntime(eventGroupId, triggerKey, moduleId)
      },
      sendConclusion: (input) => {
        const fromRuntime = currentAnalysisRuntimeCommands()?.sendConclusion
        if (fromRuntime === undefined) {
          return Promise.reject(new Error('macro-research:analysis-conclusion-unavailable'))
        }
        return fromRuntime(input)
      }
    },
    queryMacroRatesSnapshot: () => macroResearchManualReadPortOf(ports).queryMacroRatesSnapshot?.(),
    queryPolicyPath: async (asOf) =>
      (await macroResearchManualReadPortOf(ports).queryPolicyPath?.({ asOf })) ?? { state: 'unavailable' },
    now,
    idFactory
  })
}

/** 源开关变化后重排政策路径采集作业（写档回调经能力导出调用）。 */
export function macroResearchSyncPolicyPathSchedules(): Promise<void> {
  return configuredPolicyPathRuntime?.sync() ?? Promise.resolve()
}

/**
 * 分析成功后的辰龙殿写点：writer 由 event-watch 日历后端创建，这里在调用时现取；
 * 产品分析运行时仍经此导出挂钩子，直到分析运行时迁入平台。
 */
export function recordDragonHallWithConfiguredWriter(input: Readonly<{
  run: Parameters<typeof recordDragonHallEntry>[0]['run']
  summary: Parameters<typeof recordDragonHallEntry>[0]['summary']
}>): void {
  recordDragonHallEntry({
    writer: configuredDragonHallWriter,
    run: input.run,
    summary: input.summary
  })
}

export function installMacroResearchRuntime(
  ports: MacroResearchRuntimePlatformPorts
): MacroResearchRuntimeLifecycle | undefined {
  if (ports.productId === undefined || ports.jobRuntime === undefined || ports.ipc === undefined) return undefined
  let started = false
  let disposed = false
  let disposeRuntime: (() => void) | undefined
  const start = (): void => {
    if (started || disposed) return
    started = true
    disposeRuntime = buildMacroResearchRuntime(ports)
    // 手工宏观三条 IPC 的读口由统一装配自建；依赖（仓储/读口/AR 命令）均在调用时晚取，
    // 不依赖产品 bootstrap 的旧注入。
    buildManualMacroReads(ports)
  }
  const dispose = (): void => {
    disposed = true
    setMacroResearchManualMacroReads(undefined)
    configuredPolicyPathRuntime = undefined
    configuredDragonHallWriter = undefined
    configureMacroResearchSourceWatchPort(undefined)
    disposeRuntime?.()
    disposeRuntime = undefined
  }
  const unregister = ports.registerDisposer?.(async () => { dispose() })
  void unregister
  return Object.freeze({ start, dispose })
}

function buildMacroResearchRuntime(ports: MacroResearchRuntimePlatformPorts): () => void {
  const productId = ports.productId as string
  const jobRuntime = ports.jobRuntime as JobRuntime
  const register = ports.ipc!.register
  const log = ports.log
  const readPorts = ports.readPorts
  const eventWatch = readPorts?.get<Readonly<{
    calendarBackend?: () => EventWatchCalendarBackendHandle | undefined
  }>>('event-watch')
  const intelligence = readPorts?.get<Readonly<{
    sourceProfileStore?: Readonly<{ resolveProfile: (sourceId: string) => Promise<Readonly<{ enabled?: boolean }>> }>
    listMetricEvents?: () => readonly Readonly<{ sourceId?: string; metricKey?: string; actual?: number; releaseTime: string }>[]
  }>>('intelligence')
  const marketWatch = readPorts?.get<Readonly<{
    queryMacroMarketSnapshot?: () => unknown
  }>>('market-watch')
  const backend = eventWatch?.calendarBackend?.()
  configureMacroResearchSourceWatchPort(undefined)
  const listMetricEvents = () =>
    (intelligence?.listMetricEvents?.() ?? []) as unknown as MetricIntelligenceEvent[]
  const macroMarketStore = marketWatchMacroMarket()?.store

  // 宏观市场 / 利率快照与历史 as-of 读口：数据源都从统一读口取，能力侧只做查询组合。
  const marketQuery: MacroSnapshotQuery = {
    snapshot: () => (marketWatch?.queryMacroMarketSnapshot?.() ?? undefined) as never
  }
  setMacroResearchMarketSnapshotQuery(marketQuery)
  const ratesSnapshot = createMacroRatesSnapshotQuery({
    ...(macroMarketStore === undefined ? {} : { store: macroMarketStore }),
    listMetricEvents
  })
  setMacroResearchRatesSnapshotQuery({ snapshot: ratesSnapshot.snapshot })
  setMacroRatesSnapshotToolReader(() => ratesSnapshot.snapshot())
  registerMacroRatesIpc(productId, register, { snapshot: ratesSnapshot.snapshot },
    log === undefined ? {} : { log })
  const historyAsOf = createMacroHistoryAsOfQuery({
    ...(macroMarketStore === undefined ? {} : { macroMarket: macroMarketStore }),
    listMetricEvents
  })
  setMacroResearchHistoryAsOfQuery(historyAsOf)

  if (macroMarketStore !== undefined) {
    registerMacroMarketIpc(productId, register, undefined, {
      macroSeriesStore: macroMarketStore as never
    })
  }

  if (backend === undefined) return () => undefined

  configuredDragonHallWriter = backend.zodiacHallWriter as unknown as ReturnType<typeof asHallWriter>
  const isPolicyPathEnabled = async () =>
    (await intelligence?.sourceProfileStore?.resolveProfile('policy-path-market'))?.enabled === true
  const policyPathQueryService: PolicyPathQueryService = createPolicyPathQueryService({
    calendar: backend.calendarQueryService,
    facts: backend.policyPathFacts,
    observations: backend.policyPathObservations,
    marketLinks: backend.policyPathMarketLinks,
    readTargetRange: () => readPublishedTargetRange(listMetricEvents())
  })
  setMacroResearchPolicyPathQueryReader({ read: input => policyPathQueryService.read(input) })
  setMacroResearchPolicyPathQuery({
    read: createPolicyPathContextRead({
      query: policyPathQueryService,
      isSourceEnabled: isPolicyPathEnabled
    })
  })
  registerPolicyPathIpc(productId, register, policyPathQueryService)
  const policyPathRuntime = createPolicyPathRuntime({
    jobRuntime,
    repository: backend.repository,
    policyFacts: backend.policyPathFacts,
    policyObservations: backend.policyPathObservations,
    policyMarketLinks: backend.policyPathMarketLinks,
    fetch: url => (ports.platformFetch ?? fetch)(url as never).then(response => ({
      ok: response.ok,
      status: response.status,
      text: () => response.text()
    })),
    isEnabled: isPolicyPathEnabled
  })
  configuredPolicyPathRuntime = policyPathRuntime
  configureMacroResearchSourceWatchPort({
    onSourceEnabledChanged: (sourceId) => {
      if (sourceId === 'policy-path-market') void macroResearchSyncPolicyPathSchedules()
    },
    syncPolicyPathSchedules: macroResearchSyncPolicyPathSchedules
  })
  policyPathRuntime.start()

  return () => {
    configuredPolicyPathRuntime = undefined
    configuredDragonHallWriter = undefined
    configureMacroResearchSourceWatchPort(undefined)
  }
}
