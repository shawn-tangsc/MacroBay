/**
 * event-watch 日历运行时组合段：从已建好的日历后端接线读侧、作业、写动作与 IPC，
 * 由 `eventWatchCalendarRuntime.ts` 在 `start()` 中调用。
 */
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { getNotificationRuntime } from '@platform/notifications'
import { getPlatformFetch } from '@platform/network/platformFetch'
import { createFredObservationsFetcher, readFredIndicatorYoY, type FredObservationsFetcher } from '@capabilities/event-watch/browser'
import { allSources } from '@capabilities/data-sources/browser'
import { requestZeroXRouterCalendarJsonBody, zeroXRouterSourcePolicy, type SourceProfileStore } from '@capabilities/data-sources'
import {
  CALENDAR_NARWHAL_TICK_JOB,
  autoEnrollCalendarProviders,
  composeStoredManualCalendar,
  createBeaOfficialReleaseJobRuntime,
  createBlsEmploymentMvpEvidence,
  createBlsEmploymentMvpRefreshService,
  createBlsScheduleAndLatestValuesSyncWorkflow,
  createBlsScheduleAndValuesScheduler,
  createCalendarReminderSettingsStore,
  createEnabledCalendarFeeds,
  createEnabledZeroXRouterFeeds,
  createEvidenceTaskRecorder,
  createMacroCalendarJobsWiring,
  createMacroCalendarProviderSettingsService,
  createMacroCalendarWriteActions,
  createMacroIndicatorReadService,
  createNarwhalCalendarAssembly,
  createNarwhalStandardRowsWriter,
  createOxDivisionMemberStore,
  createUnifiedMacroCalendarProfileStore,
  eventWatchWorkLogWritePoints,
  landedFilterReader,
  readFredObservationForPeriod,
  readMacroIndicatorCardGap,
  readNextReleaseForMetric,
  readPolymarketConsensus,
  readStandardActuals,
  registerMacroEconomicCalendarIpc,
  registerMacroIndicatorIpc,
  readSurveyConsensusForRelease,
  startCalendarStandardRows,
  wireCalendarReadings,
  wireMacroCalendarEventInterpretation,
  wireZeroXRouterCalendarSchedule,
  type MacroCalendarWriteOps
} from '@capabilities/event-watch'
import { createOxDivisionIpcHandler } from '@capabilities/event-watch/ipc/oxDivisionIpc'
import { OX_DIVISION_IPC_METHODS } from '@capabilities/event-watch/contracts/oxDivisionIpc'
import { configureEventWatchIpc } from '../ipc/registerEventWatchIpc'
import { searchReleaseValueDepsOfPorts } from '../tools/searchReleaseValueToolHandler'
import {
  configureEventWatchCalendarBackend, configureEventWatchInternalEvidencePort, configureEventWatchSourceWatchPort
} from '../public-query/eventWatchReadPorts'
import type { EventWatchCalendarPlatformPorts } from './eventWatchCalendarRuntime'

type EventWatchCalendarBackend = ReturnType<typeof import('@capabilities/event-watch').createMacroCalendarScheduleBackend>
type EventWatchCalendarEvidenceArchive = ReturnType<typeof import('@capabilities/event-watch').createMacroCalendarEvidenceArchive>
type EventWatchCalendarProfileStore = ReturnType<typeof import('@capabilities/event-watch').createUnifiedMacroCalendarProfileStore>
type EventWatchOxDivisionMembers = ReturnType<typeof import('@capabilities/event-watch').createOxDivisionMemberStore>
type EventWatchCalendarQueryService = ReturnType<typeof import('@capabilities/event-watch').createMacroEconomicCalendarQueryService>
type EventWatchSourceRequestQueue = ReturnType<typeof import('@capabilities/data-sources').createSourceRequestGovernanceQueue>

let configuredCalendarOps: MacroCalendarWriteOps | undefined
let configuredSyncSchedules: (() => Promise<void>) | undefined
let configuredSourceToggleListeners = new Map<string, () => void>()

/** 能力侧日历写动作（产品 agent 工具仍经此入口取用，直到工具迁入平台目录）。 */
export function eventWatchMacroCalendarOps(): MacroCalendarWriteOps {
  return configuredCalendarOps ?? createUnavailableCalendarOps()
}

/** 源开关变化后重排日历相关作业（data-sources 的写档回调经读口调用）。 */
export function eventWatchSyncCalendarSchedules(): Promise<void> {
  return configuredSyncSchedules?.() ?? Promise.resolve()
}

/** 某个源刚被开关：通知日历读侧刷新该源的启用快照（缓存的是开关，不是数据）。 */
export function eventWatchOnSourceEnabledChanged(sourceId: string): void {
  configuredSourceToggleListeners.get(sourceId)?.()
}

/** 整批源档案变更后刷新所有日历读侧开关快照（data-sources 写档回调调用）。 */
export function eventWatchRefreshSourceToggles(): void {
  for (const refresh of configuredSourceToggleListeners.values()) refresh()
}

function createUnavailableCalendarOps(): MacroCalendarWriteOps {
  const unavailable = async () => ({ state: 'failed' as const, failureCode: 'calendar-runtime-unconfigured' })
  return {
    saveProviderProfile: unavailable as never,
    runProviderNow: unavailable as never,
    testProviderConnection: unavailable as never,
    setReleaseTime: unavailable as never,
    clearReleaseTime: unavailable as never,
    refreshBlsEmployment: unavailable as never,
    refreshFedFomc: unavailable as never,
    syncBlsSchedule: unavailable as never,
    previewManualIcs: unavailable as never,
    importManualIcs: unavailable as never,
    readConfiguration: async () => ({ providers: {}, releaseTimes: {} }),
    readProviderState: async () => null,
    readReleaseTime: async () => null
  }
}

export function resetEventWatchCalendarRuntimeState(): void {
  configuredCalendarOps = undefined
  configuredSyncSchedules = undefined
  configuredSourceToggleListeners = new Map()
  configureEventWatchSourceWatchPort(undefined)
  configureEventWatchInternalEvidencePort(undefined)
}

export type EventWatchCalendarCompositionInput = Readonly<{
  ports: EventWatchCalendarPlatformPorts
  dataDir: string
  jobRuntime: JobRuntime
  productId: string
  register: ProductIpcRegistrar
  log: EventWatchCalendarPlatformPorts['log']
  macroCalendarBackend: EventWatchCalendarBackend
  evidenceArchive: EventWatchCalendarEvidenceArchive
  evidenceReady: boolean
  sourceProfileStore: SourceProfileStore
  sourceCredentials: Readonly<{ getByRef: (ref: string) => Promise<Readonly<{ apiKey?: string }> | null | undefined> }>
  requestGovernanceQueue: EventWatchSourceRequestQueue
  calendarProfiles: EventWatchCalendarProfileStore
  oxDivisionMembers: EventWatchOxDivisionMembers
  macroEconomicCalendarQueryService: EventWatchCalendarQueryService
  analysisDatabase: import('node:sqlite').DatabaseSync
  analysisSqlite: Readonly<{ database: import('node:sqlite').DatabaseSync; close: () => void }>
  blsPythonRequestsBridge: ReturnType<typeof import('@capabilities/event-watch').createBlsPythonRequestsBridge>
  fetchText: (url: string, sourceId: string) => Promise<string>
}>

export function startEventWatchCalendarComposition(input: EventWatchCalendarCompositionInput): () => void {
  const nowString = () => new Date().toISOString()
  const {
    ports, dataDir, jobRuntime, productId, register: rawRegister, log, macroCalendarBackend, evidenceArchive, evidenceReady,
    sourceProfileStore, sourceCredentials, requestGovernanceQueue, calendarProfiles, oxDivisionMembers,
    macroEconomicCalendarQueryService, analysisDatabase, analysisSqlite, blsPythonRequestsBridge, fetchText
  } = input
  // IPC 归哪个产品由平台装配注入的 productId 决定；能力内的旧命名空间常量只作兼容标识，
  // 不能拿它当注册键，否则产品改名后这些方法会登记到旧产品名下、启动校验直接失败。
  const register: ProductIpcRegistrar = (_owner, method, handler) => rawRegister(productId, method, handler)
  const blsEmploymentMvpRefresh = createBlsEmploymentMvpRefreshService({
    valuesBridge: blsPythonRequestsBridge,
    evidence: evidenceReady ? createBlsEmploymentMvpEvidence({ archive: evidenceArchive }) : undefined,
    repository: macroCalendarBackend.repository,
    now: nowString
  })
  const readEnabledCalendarFeeds = createEnabledCalendarFeeds({
    listProfiles: () => sourceProfileStore.listProfiles()
  })
  const calendarReminderSettings = createCalendarReminderSettingsStore(join(dataDir, 'calendar-event-reminder.json'))
  const zeroXRouterCredential = async () => {
    const profile = await sourceProfileStore.resolveProfile(zeroXRouterSourcePolicy.sourceId)
    return profile.credentialRef ? sourceCredentials.getByRef(profile.credentialRef) : null
  }
  const readReadiness = async () => {
    const enabled = (await sourceProfileStore.resolveProfile(zeroXRouterSourcePolicy.sourceId)).enabled === true
    return { enabled, hasCredential: Boolean((await zeroXRouterCredential())?.apiKey) }
  }
  const marketCalendar = composeStoredManualCalendar({
    storage: macroCalendarBackend.storage,
    archive: evidenceArchive,
    evidenceReady,
    valueOverrides: macroCalendarBackend.valueOverrides,
    ...(log === undefined ? {} : { log }),
    requestGovernanceQueue,
    readEnabledFeeds: readEnabledCalendarFeeds,
    triggerCollection: async () => {
      try {
        await jobRuntime.enqueueManual(CALENDAR_NARWHAL_TICK_JOB, { deferDuringStartupQuiet: true })
        return 'triggered' as const
      } catch {
        return 'failed' as const
      }
    },
    jobRuntime,
    readLandedFilter: landedFilterReader(calendarReminderSettings),
    getApiKey: async () => (await zeroXRouterCredential())?.apiKey,
    readReadiness,
    requestJsonBody: requestZeroXRouterCalendarJsonBody
  })

  const zeroXRouterSchedule = wireZeroXRouterCalendarSchedule({
    jobRuntime,
    database: macroCalendarBackend.storage.database,
    analysisDatabase,
    refreshAutomatic: feeds => marketCalendar.refreshAutomatic(feeds),
    readReadiness,
    readEnabledFeeds: createEnabledZeroXRouterFeeds({ listProfiles: () => sourceProfileStore.listProfiles() }),
    ...(log === undefined ? {} : { log }),
    writeLayer: macroCalendarBackend.writeLayer
  })

  const invocation = ports.structuredModelInvocation ?? {
    invoke: () => Promise.reject(new Error('structured-model-invocation-unavailable'))
  } as unknown as NonNullable<CapabilityRuntimePorts['structuredModelInvocation']>
  const releaseSearchDeps = searchReleaseValueDepsFor(ports)
  configuredSourceToggleListeners = new Map()
  const wiring = wireCalendarReadings({
    database: macroCalendarBackend.storage.database,
    jobRuntime,
    calendarReminderSettings,
    dependencies: {
      sourceProfileStore,
      sourceCredentials,
      queryMacroEconomicCalendarMonth: (queryInput: unknown) =>
        macroEconomicCalendarQueryService.queryMonth(queryInput as never),
      fetchText: (url, sourceId) => fetchText(url, sourceId),
      workLogWrites: eventWatchWorkLogWritePoints,
      getDailyBriefingSettingsView: releaseSearchDeps.getSettingsView
    },
    dataDir,
    ...(releaseSearchDeps.hooks === undefined ? {} : { hooks: releaseSearchDeps.hooks }),
    submitNotification: async request => getNotificationRuntime().submit(request),
    timeZone: () => ports.getTimeZone?.() ?? 'UTC',
    ...(log === undefined ? {} : { log }),
    writeLayer: macroCalendarBackend.writeLayer,
    valueOverrides: macroCalendarBackend.valueOverrides,
    releaseTimeOverrides: macroCalendarBackend.releaseTimeOverrides,
    onSourceToggle: (sourceId, refresh) => {
      configuredSourceToggleListeners.set(sourceId, refresh)
    }
  })

  const { fredObservations } = wireCalendarIndicatorReadings({
    register,
    repository: macroCalendarBackend.repository,
    database: macroCalendarBackend.storage.database,
    fetchText: (url, sourceId) => fetchText(url, sourceId)
  })
  const blsScheduleAndLatestValues = createBlsScheduleAndLatestValuesSyncWorkflow({
    schedule: macroCalendarBackend.blsEmploymentSchedule,
    repository: macroCalendarBackend.repository,
    refresh: blsEmploymentMvpRefresh,
    now: nowString
  })
  const macroCalendarJobs = createMacroCalendarJobsWiring({
    jobRuntime,
    profiles: calendarProfiles,
    health: macroCalendarBackend.health,
    ...(log === undefined ? {} : { log }),
    database: macroCalendarBackend.storage.database,
    readActual: async (metricKey, periodKey) =>
      (await readFredObservationForPeriod(metricKey, periodKey, fredObservations))?.value,
    releaseValueLookup: wiring.releaseValueLookup,
    webMetadataAnalyst: wiring.webMetadataAnalyst,
    releaseTimeOverrides: macroCalendarBackend.releaseTimeOverrideStore,
    releaseTimeOverrideCache: macroCalendarBackend.releaseTimeOverrides,
    divisionMembers: oxDivisionMembers,
    workLogWrites: eventWatchWorkLogWritePoints,
    valueFilledPush: {
      invoke: invocation.invoke,
      submitNotification: request => getNotificationRuntime().submit(request),
      recentNotifications: async () =>
        (await getNotificationRuntime().list({ productId, limit: 100 })).items
    }
  })
  let releasesLanded: ReturnType<typeof startCalendarStandardRows> | undefined
  const beaOfficialReleaseJobs = macroCalendarBackend.beaOfficialReleaseRefresh
    ? createBeaOfficialReleaseJobRuntime({
        jobRuntime,
        profiles: calendarProfiles,
        refresh: macroCalendarBackend.beaOfficialReleaseRefresh,
        onLanded: () => releasesLanded?.() ?? Promise.resolve()
      })
    : undefined
  const blsScheduleAndValuesScheduler = createBlsScheduleAndValuesScheduler({
    jobRuntime,
    workflow: blsScheduleAndLatestValues,
    readEnabled: async () =>
      (await calendarProfiles.list()).some(profile => profile.providerId === 'macro-calendar-bls' && profile.enabled),
    now: () => new Date()
  })
  const macroCalendarProviderSettings = createMacroCalendarProviderSettingsService({
    profiles: calendarProfiles,
    health: macroCalendarBackend.healthStore,
    jobs: macroCalendarJobs
  })
  const readyCalendarProviders = [
    'macro-calendar-fed',
    ...(macroCalendarBackend.beaOfficialReleaseRefresh ? ['macro-calendar-bea' as const] : []),
    ...(macroCalendarBackend.blsEmploymentSchedule ? ['macro-calendar-bls' as const] : [])
  ] as const
  releasesLanded = startCalendarStandardRows({
    database: macroCalendarBackend.storage.database,
    analysisDatabase,
    jobRuntime,
    profiles: calendarProfiles,
    listEffectiveMonthAsOf: macroCalendarBackend.repository.listEffectiveMonthAsOf,
    after: Promise.resolve(),
    readFredObservationForPeriod,
    fredObservations: () => fredObservations,
    ...(log === undefined ? {} : { log }),
    writeLayer: macroCalendarBackend.writeLayer,
    reportStartupInventory: macroCalendarBackend.reportStartupWriteRecords
  })
  const narwhalCalendarAssembly = createNarwhalCalendarAssembly({
    jobRuntime,
    repository: macroCalendarBackend.repository,
    appendStandardRows: createNarwhalStandardRowsWriter({ database: () => macroCalendarBackend.storage.database }),
    fetchImpl: ports.platformFetch ?? getPlatformFetch(),
    getCredential: credentialRef => sourceCredentials.getByRef(credentialRef).then(credential => credential ?? null),
    readSourceGate: async () => {
      const sourceId = 'macro-calendar-narwhal-economic-data'
      const source = allSources().find(candidate => candidate.sourceId === sourceId)
      if (source === undefined) return { visibility: 'hidden', enabled: false }
      const profile = (await calendarProfiles.list()).find(candidate => candidate.providerId === source.providerId)
      return { visibility: source.visibility, enabled: profile?.enabled === true }
    },
    now: Date.now
  })
  void narwhalCalendarAssembly.initialize()
  blsScheduleAndValuesScheduler.initialize()
  void autoEnrollCalendarProviders({ profiles: calendarProfiles, readyProviderIds: readyCalendarProviders })
    .then(() => {
      void macroCalendarJobs.initialize()
      return beaOfficialReleaseJobs?.initialize()
    })
    .catch(() => undefined)
  configuredSyncSchedules = async () => {
    await zeroXRouterSchedule.syncSchedule()
    await narwhalCalendarAssembly.syncSchedule()
  }
  configureEventWatchSourceWatchPort({
    refreshSourceToggles: eventWatchRefreshSourceToggles,
    onSourceEnabledChanged: eventWatchOnSourceEnabledChanged,
    syncCalendarSchedules: eventWatchSyncCalendarSchedules
  })
  void (async () => {
    const refresh = macroCalendarBackend.fedFomcRefresh
    if (!refresh) return
    const now = nowString()
    const meetingDate = macroCalendarBackend.policyPathFacts.readLatestMeeting(now)
    if (!meetingDate) return
    const decided = macroCalendarBackend.policyPathFacts.read(meetingDate)
    const hasEarlier = macroCalendarBackend.policyPathFacts.readLatestDecisionBefore(meetingDate) !== undefined
    if (decided?.targetRange && hasEarlier) return
    await refresh.refresh({ eventKey: `US.FOMC.${meetingDate}`, confirmed: true })
  })().catch(() => undefined)

  const macroCalendarWriteActions = createMacroCalendarWriteActions({
    manualBlsIcs: macroCalendarBackend.manualBlsIcs,
    providerSettings: macroCalendarProviderSettings,
    connection: {
      testProviderConnection: macroCalendarBackend.testProviderConnection,
      releaseTimeOverrides: macroCalendarBackend.releaseTimeOverrides,
      releaseTimeOverrideStore: macroCalendarBackend.releaseTimeOverrideStore,
      valueOverrides: macroCalendarBackend.valueOverrides,
      valueOverrideStore: macroCalendarBackend.valueOverrideStore
    },
    blsEmploymentRefresh: blsEmploymentMvpRefresh,
    blsEmploymentSchedule: blsScheduleAndLatestValues,
    fedFomcRefresh: macroCalendarBackend.fedFomcRefresh
  })
  const macroCalendarOps: MacroCalendarWriteOps = {
    saveProviderProfile: payload => macroCalendarWriteActions.saveProviderProfile(payload),
    runProviderNow: providerId => macroCalendarWriteActions.runProviderNow({ providerId }),
    testProviderConnection: providerId => macroCalendarWriteActions.testProviderConnection({ providerId }),
    setReleaseTime: payload => macroCalendarWriteActions.setReleaseTime(payload),
    clearReleaseTime: eventKey => macroCalendarWriteActions.clearReleaseTime({ eventKey }),
    refreshBlsEmployment: payload => macroCalendarWriteActions.refreshBlsEmployment(payload),
    refreshFedFomc: payload => macroCalendarWriteActions.refreshFedFomc(payload),
    syncBlsSchedule: payload => macroCalendarWriteActions.syncBlsSchedule(payload),
    previewManualIcs: payload => macroCalendarWriteActions.previewManualIcs(payload),
    importManualIcs: payload => macroCalendarWriteActions.importManualIcs(payload),
    readConfiguration: async () => {
      const [profiles, overrides] = await Promise.all([
        calendarProfiles.list(),
        macroCalendarBackend.releaseTimeOverrideStore.list()
      ])
      return {
        providers: Object.fromEntries(profiles.map(profile => [profile.providerId, profile.enabled === true])),
        releaseTimes: Object.fromEntries(overrides.map(override => [
          override.eventKey,
          { scheduledAt: override.scheduledAt, scheduledDate: override.scheduledDate }
        ]))
      }
    },
    readProviderState: async providerId => {
      const profile = (await calendarProfiles.list()).find(candidate => candidate.providerId === providerId)
      return profile ? profile.enabled === true : null
    },
    readReleaseTime: async eventKey => {
      const override = await macroCalendarBackend.releaseTimeOverrideStore.get(eventKey)
      return override
        ? { scheduledAt: override.scheduledAt, scheduledDate: override.scheduledDate }
        : null
    }
  }
  configuredCalendarOps = macroCalendarOps

  registerMacroEconomicCalendarIpc(
    register,
    macroCalendarBackend.repository,
    macroCalendarBackend.manualBlsIcs,
    macroCalendarProviderSettings,
    {
      ...macroCalendarBackend,
      calendarBackfill: {
        database: macroCalendarBackend.storage.database,
        now: () => new Date(),
        members: oxDivisionMembers,
        ...(ports.workLog === undefined ? {} : {
          evidenceTask: createEvidenceTaskRecorder({ database: analysisDatabase, workLog: ports.workLog as never })
        }),
        ...(log === undefined ? {} : { log })
      }
    },
    blsEmploymentMvpRefresh,
    blsScheduleAndLatestValues,
    macroCalendarBackend.fedFomcRefresh,
    marketCalendar,
    { database: macroCalendarBackend.storage.database },
    wireMacroCalendarEventInterpretation({
      repository: macroCalendarBackend.repository,
      database: macroCalendarBackend.storage.database,
      invoke: invocation.invoke,
      jobRuntime,
      readLocale: () => ports.getAppLanguage?.() ?? Promise.resolve('zh-CN'),
      queryMonth: wiring.standardCalendarReader.queryMonth,
      queryEventByKey: wiring.standardCalendarReader.queryEventByKey,
      ...(log === undefined ? {} : { log }),
      workLogWrites: eventWatchWorkLogWritePoints,
      submitNotification: request => getNotificationRuntime().submit(request)
    }),
    wiring.monthLevelProviders,
    { queryMonth: wiring.standardCalendarReader.queryMonth },
    log,
    wiring.pushUpcomingToPhone
  )
  register(productId, OX_DIVISION_IPC_METHODS.members, createOxDivisionIpcHandler(oxDivisionMembers))

  // 剩余 4 条提醒/任务/重试通道与工具依赖由能力侧自注册；依赖在这里一并交进去。
  configureEventWatchIpc({
    productId,
    ipc: { register },
    calendarReminder: wiring.calendarReminder,
    oxCalendarJobs: { ...macroCalendarJobs, ...(log === undefined ? {} : { log }) },
    retryCalendarBroadcast: wiring.retryCalendarBroadcast,
    dataDir,
    getAppLanguage: ports.getAppLanguage ?? (async () => 'zh-CN' as const),
    webSearch: ports.webSearch,
    macroCalendarOps
  })

  return () => {
    resetEventWatchCalendarRuntimeState()
    configureEventWatchCalendarBackend(undefined)
    narwhalCalendarAssembly.dispose()
    blsScheduleAndValuesScheduler.dispose()
    void marketCalendar.dispose()
    void beaOfficialReleaseJobs?.dispose()
    macroCalendarJobs.dispose()
    zeroXRouterSchedule.dispose()
    macroCalendarBackend.dispose()
    analysisSqlite.close()
  }
}


function searchReleaseValueDepsFor(ports: EventWatchCalendarPlatformPorts) {
  return searchReleaseValueDepsOfPorts({
    ...(ports.webSearch === undefined ? {} : { webSearch: ports.webSearch }),
    ...(ports.dataDir === undefined ? {} : { dataDir: ports.dataDir })
  })
}


/** 三张关键指标卡的只读接线（通道归 event-watch manifest 的 `intelligence.macro.indicator.read`）。 */
function wireCalendarIndicatorReadings(input: Readonly<{
  register: Parameters<typeof registerMacroIndicatorIpc>[0]
  repository: Parameters<typeof createMacroIndicatorReadService>[0]
  database: Parameters<typeof readNextReleaseForMetric>[0]
  fetchText: (url: string, sourceId: string) => Promise<string>
}>): Readonly<{ fredObservations: FredObservationsFetcher }> {
  const fredObservations = createFredObservationsFetcher(input.fetchText)
  registerMacroIndicatorIpc(input.register, createMacroIndicatorReadService(input.repository, {
    readOfficialYoY: (metricKey) => readFredIndicatorYoY(metricKey, fredObservations),
    nextReleaseFor: (metricKey, asOf) => readNextReleaseForMetric(input.database, { metricKey, asOf }),
    readSurveyConsensus: (survey) => readSurveyConsensusForRelease(input.database, survey),
    readStandardActual: (metricKey, asOf) => readStandardActuals(input.database, { metricKey, asOf }),
    readMarketConsensus: (consensus) => readPolymarketConsensus({
      ...consensus, fetchText: (url) => input.fetchText(url, 'policy-path-market')
    }),
    readCardGap: (metricKey, asOf) => readMacroIndicatorCardGap(input.database, { metricKey, asOf })
  }))
  return Object.freeze({ fredObservations })
}
