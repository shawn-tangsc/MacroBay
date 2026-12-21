/**
 * event-watch 统一运行时的日历装配入口：从统一 `CapabilityRuntimePorts` 自建日历存储与后端，
 * 组合段（读侧、作业、IPC、写动作）在 `eventWatchCalendarComposition.ts`。
 *
 * 平台装配顺序里 event-watch configure 早于 intelligence configure，所以真正的构建放在返回的
 * `start()` 里：此时所有能力的 configure 已完成，跨能力读口（intelligence 的共享 profile/raw
 * 记录/取文、data-sources 的凭据/治理队列）已就绪。
 */
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import type { JobRuntime } from '@platform/jobs'
import {
  createProfileJsonStorage,
  createRawRecordStore,
  createIntelligenceCredentialJsonStorage,
  createIntelligenceCredentialStore,
  createSourceProfileStore,
  createSourceRequestGovernanceQueue,
  createIntelligenceFetchText,
  type RawRecordStore,
  type SourceProfileStore
} from '@capabilities/data-sources'
import { sourceCatalogReader, sourceItemReader } from '@capabilities/data-sources/browser'
import {
  createBlsPythonRequestsBridge,
  createMacroCalendarEvidenceArchive,
  createMacroCalendarProviderProfileJsonStorage,
  createMacroCalendarProviderProfileStore,
  createMacroCalendarScheduleBackend,
  createMacroEconomicCalendarQueryService,
  createOxDivisionMemberFileStorage,
  createOxDivisionMemberStore,
  createUnifiedMacroCalendarProfileStore,
  createZodiacHallWriter,
  installLegacyCalendarPorts,
  wireInterpretationBodyReader
} from '@capabilities/event-watch'
import { wireWorkLogBodyReader } from '@platform/agent-hall/read/workLogBodyResolver'
import { analysisBodyOf } from '@platform/ai/analysis-run/store/bodyRead'
import { configureEventWatchCalendarBackend } from '../public-query/eventWatchReadPorts'
import { createBlsApiCompatibilityHost } from '../macro-calendar/bls-api/blsApiCompatibilityHost'
import type { BlsApiCompatibilityProbe } from '../macro-calendar/bls-api/blsApiCompatibilityProbe'
import {
  resetEventWatchCalendarRuntimeState,
  startEventWatchCalendarComposition
} from './eventWatchCalendarComposition'

export {
  eventWatchMacroCalendarOps,
  eventWatchOnSourceEnabledChanged,
  eventWatchRefreshSourceToggles,
  eventWatchSyncCalendarSchedules
} from './eventWatchCalendarComposition'

/** 本模块实际用到的统一端口字段（能力包窄口；字段可选，缺关键依赖时不装日历运行时）。 */
export type EventWatchCalendarPlatformPorts = Readonly<{
  productId?: CapabilityRuntimePorts['productId']
  dataDir?: CapabilityRuntimePorts['dataDir']
  jobRuntime?: CapabilityRuntimePorts['jobRuntime']
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  platformFetch?: CapabilityRuntimePorts['platformFetch']
  getAppLanguage?: CapabilityRuntimePorts['getAppLanguage']
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  webSearch?: CapabilityRuntimePorts['webSearch']
  readPorts?: CapabilityRuntimePorts['readPorts']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  structuredModelInvocation?: CapabilityRuntimePorts['structuredModelInvocation']
  log?: CapabilityRuntimePorts['log']
  workLog?: CapabilityRuntimePorts['workLog']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
  openAgentChangeLog?: CapabilityRuntimePorts['openAgentChangeLog']
}>

export type EventWatchCalendarLifecycle = Readonly<{ start: () => void; dispose: () => void }>

const blsApiCompatibilityHost = createBlsApiCompatibilityHost()

/** [secret] API 兼容探针：能力运行时初始化后暴露给需要它的宿主读口（不再由产品 bootstrap 初始化）。 */
export function getBlsApiCompatibilityProbe(): BlsApiCompatibilityProbe | undefined {
  return blsApiCompatibilityHost.getProbe()
}

/** 装配一次日历运行时；依赖不足（缺 dataDir / jobRuntime / ipc）时返回 undefined。 */
export function installEventWatchCalendarRuntime(
  ports: EventWatchCalendarPlatformPorts
): EventWatchCalendarLifecycle | undefined {
  if (ports.dataDir === undefined || ports.jobRuntime === undefined || ports.ipc === undefined) return undefined
  let started = false
  let disposed = false
  let disposeRuntime: (() => void) | undefined
  const start = (): void => {
    if (started || disposed) return
    started = true
    disposeRuntime = buildCalendarRuntime(ports)
  }
  const dispose = (): void => {
    disposed = true
    resetEventWatchCalendarRuntimeState()
    disposeRuntime?.()
    disposeRuntime = undefined
  }
  const unregister = ports.registerDisposer?.(async () => { dispose() })
  void unregister
  return Object.freeze({ start, dispose })
}

function buildCalendarRuntime(ports: EventWatchCalendarPlatformPorts): () => void {
  installLegacyCalendarPorts()
  blsApiCompatibilityHost.initialize(Object.freeze({ platformFetch: ports.platformFetch }))
  const dataDir = ports.dataDir as string
  const jobRuntime = ports.jobRuntime as JobRuntime
  const productId = ports.productId as string
  const register = ports.ipc!.register
  const log = ports.log
  const readPorts = ports.readPorts
  const intelligence = readPorts?.get<Readonly<{
    sourceProfileStore?: SourceProfileStore
    rawRecordStore?: RawRecordStore
    fetchText?: (url: string, sourceId: string) => Promise<string>
  }>>('intelligence')
  const dataSources = readPorts?.get<Readonly<{
    sourceCredentials?: Readonly<{ getByRef: (ref: string) => Promise<Readonly<{ apiKey?: string }> | null | undefined> }>
    requestGovernanceQueue?: ReturnType<typeof createSourceRequestGovernanceQueue>
  }>>('data-sources')

  const sourceProfileStore = intelligence?.sourceProfileStore ?? createSourceProfileStore(
    createProfileJsonStorage(join(dataDir, 'intelligence-source-profiles.json')), sourceCatalogReader, sourceItemReader)
  const credentialStore = createIntelligenceCredentialStore(
    createIntelligenceCredentialJsonStorage(join(dataDir, 'intelligence-credentials.json')))
  const sourceCredentials = dataSources?.sourceCredentials ?? {
    getByRef: (ref: string) => credentialStore.getByRef(ref as never)
  }
  const requestGovernanceQueue = dataSources?.requestGovernanceQueue ?? createSourceRequestGovernanceQueue({ now: Date.now })
  const rawRecordStore = intelligence?.rawRecordStore ?? createRawRecordStore()
  const fetchText = intelligence?.fetchText
    ?? createIntelligenceFetchText({ profileStore: sourceProfileStore, credentialStore, catalog: sourceCatalogReader })

  const legacyCalendarProfiles = createMacroCalendarProviderProfileStore(
    createMacroCalendarProviderProfileJsonStorage(join(dataDir, 'macro-calendar-provider-profiles.json')))
  const calendarProfiles = createUnifiedMacroCalendarProfileStore(sourceProfileStore, legacyCalendarProfiles)
  const evidenceArchive = createMacroCalendarEvidenceArchive({
    rawRecords: rawRecordStore,
    archiveDirectory: join(dataDir, 'macro-calendar-evidence'),
    ...(log === undefined ? {} : { log: (level, event, fields) => log(level, event, fields) })
  })
  const evidenceMigration = evidenceArchive.migrateInlineBodies()
  const evidenceReady = evidenceMigration.state !== 'unavailable'
  const blsPythonRequestsBridge = createBlsPythonRequestsBridge({})
  const macroCalendarBackend = createMacroCalendarScheduleBackend({
    dataDir,
    rawRecords: rawRecordStore,
    blsScheduleBridge: blsPythonRequestsBridge,
    evidenceArchive,
    evidenceReady,
    profiles: calendarProfiles,
    ...(log === undefined ? {} : { log })
  })
  const oxDivisionMembers = createOxDivisionMemberStore(
    createOxDivisionMemberFileStorage(join(dataDir, 'ox-division-members.json')))
  const macroEconomicCalendarQueryService = createMacroEconomicCalendarQueryService({ repository: macroCalendarBackend.repository })
  configureEventWatchCalendarBackend({
    repository: macroCalendarBackend.repository,
    policyPathFacts: macroCalendarBackend.policyPathFacts,
    policyPathObservations: macroCalendarBackend.policyPathObservations,
    policyPathMarketLinks: macroCalendarBackend.policyPathMarketLinks,
    calendarQueryService: macroEconomicCalendarQueryService,
    zodiacHallWriter: createZodiacHallWriter(macroCalendarBackend.storage.database),
    database: macroCalendarBackend.storage.database,
    writeLayer: macroCalendarBackend.writeLayer
  })
  if (ports.workLog !== undefined) {
    const wireBodyReaders = (): boolean => {
      try {
        const workLog = ports.workLog as unknown as Parameters<typeof wireInterpretationBodyReader>[0]
        wireInterpretationBodyReader(workLog, macroCalendarBackend.storage.database)
        if (ports.analysisRepository !== undefined) {
          wireWorkLogBodyReader(workLog as never, (runId, options) =>
            analysisBodyOf(ports.analysisRepository as never, runId, options))
        }
        return true
      } catch {
        // 统一端口给的是延迟 work-log 代理：产品装配登记分析仓之前读它会抛，等登记后再接。
        return false
      }
    }
    if (!wireBodyReaders()) {
      const timer = setTimeout(() => { wireBodyReaders() }, 0)
      timer.unref?.()
    }
  }
  const analysisSqlite = createMarketAnalysisSqlite(join(dataDir, 'market-analysis.sqlite'))
  return startEventWatchCalendarComposition({
    ports, dataDir, jobRuntime, productId, register, log, macroCalendarBackend, evidenceArchive, evidenceReady,
    sourceProfileStore, sourceCredentials, requestGovernanceQueue, calendarProfiles, oxDivisionMembers,
    macroEconomicCalendarQueryService, analysisDatabase: analysisSqlite.database, analysisSqlite,
    blsPythonRequestsBridge, fetchText
  })
}
