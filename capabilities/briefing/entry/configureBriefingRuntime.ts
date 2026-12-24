import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import { allSources, getIntelligenceSourceDefinition, sourceCatalogReader, sourceItemReader } from '@capabilities/data-sources/browser'
import {
  createIntelligenceCredentialJsonStorage,
  createIntelligenceCredentialStore,
  createProfileJsonStorage,
  createSourceProfileStore,
  readIntelligenceRuntimeStateSync,
  silenceWindowFor,
  sourceJobIds
} from '@capabilities/data-sources'
import { decideSourceIssueWithMacroFreshness } from '@capabilities/macro-research'
import { createCapitalConditionsHttpClient, createCryptoEtfFlowClient, cryptoEtfSourcePolicy } from '@capabilities/funds-ledger'
import { openInterestUnavailable } from '@capabilities/derivatives/browser'

import type { MacroHistoryAsOfRequest, MacroHistoryAsOfResult } from '../read/macroHistoryAsOf'
import { createDailyBriefBackfillExecutor } from '../read/dailyBriefBackfill'
import { createEtfHistoryAsOf } from '../read/etfHistoryAsOf'
import { createStablecoinHistoryAsOf } from '../read/stablecoinHistoryAsOf'
import { createDailyBriefFactEnsure } from '../service/dailyBriefFactEnsure'
import { createDailyBriefFactEnsureJsonCache } from '../service/dailyBriefFactEnsureCache'
import { ensureDailyBriefFactsAtStartup } from '../service/dailyBriefFactEnsureStartup'
import { createDailyBriefSessionLinkStore } from '../service/dailyBriefSessionLinks'
import { createDailyBriefingAiSettingsService } from '../service/dailyBriefingAiSettingsService'
import { createDailyBriefingAiSettingsJsonStorage, createDailyBriefingAiSettingsStore } from '../service/dailyBriefingAiSettingsStore'
import { createEditionLanguageSettingsJsonStorage, createEditionLanguageSettingsService } from '../service/dailyBriefingLanguageSettingsService'
import { createDailyBriefingSettingsService } from '../service/dailyBriefingSettingsService'
import { createDailyBriefingPeriodDeletion } from '../service/dailyBriefingPeriodDeletion'
import { createBriefingPeriodsSource } from '../service/dailyBriefingPeriodsSource'
import { readDailyBriefingPeriodsSettings } from '../service/dailyBriefingGenerationSettings'
import { createDailyBriefingService } from '../service/dailyBriefingService'
import { createDailyBriefingSource, type BriefingAnalysisRepository, type DailyBriefingPublicQuery } from '../service/dailyBriefingSource'
import { DAILY_BRIEFING_SOURCE_IDS, declaredSourceIdsForFact } from '../service/dailyBriefingReadingSources'
import { unavailableNewsQuery } from '../service/dailyBriefingNewsFallback'
import { createDailyBriefReadinessFor } from '../service/dailyBriefReadinessGate'
import { createDailyBriefRunnerForRuntime } from '../service/dailyBriefRunnerWiring'
import { wireDailyBriefingJobs } from '../service/dailyBriefingJobs'
import { briefingNotificationPorts, createBriefingCalendarCommands, type BriefingPosterWorkLogWrites } from '../service/briefingPorts'
import { createBriefingPosterRuntimeWithWorkLog } from '../service/briefingPosterRuntime'
import { currentBriefMarketBackfill } from '../service/dailyBriefMarketBackfill'
import { resolveBriefingRunAllowedTools } from '../service/dailyBriefAgentAllowedTools'
import { macroWebReadFromHooks } from '../service/webSearchHooks'
import { registerDailyBriefingIpc } from '../ipc/registerDailyBriefingIpc'
import { configureBriefingReadPorts } from '../public-query/briefingReadPorts'
import { createDailyBriefingListedNewsQuery } from '../read/dailyBriefingListedNews'

/** briefing 的 runtime 生命周期（平台 `CapabilityRuntimeConfigurator` 的返回形状）。 */
export type BriefingRuntimeLifecycle = Readonly<{
  start?: () => Promise<void> | void
  dispose?: () => void
}>

type ReadPorts = CapabilityRuntimePorts['readPorts']

type DataSourcesPort = Readonly<{ listProfiles?: () => Promise<readonly { sourceId: string; enabled?: boolean }[]> }>
type EventWatchPort = Readonly<{
  queryMacroEconomicCalendarMonth?: (input: Readonly<{ month: string; asOf: string; maxEvents?: number }>) => Promise<unknown>
  queryMarketCalendarMonth?: (input: unknown) => unknown
  queryMarketCalendarFreshness?: () => Promise<unknown>
  readUsEquityTradingDayClosures?: (years: readonly number[]) => unknown
  calendarCommands?: Readonly<{ refreshNow?: (input: Readonly<{ timeoutMs: number }>) => Promise<unknown> }>
}>
type IntelligencePort = Readonly<{ queryNewsSentiment?: (input: never) => Promise<never> }>
type SentimentPort = Readonly<{ queryFearGreedSnapshot?: (input: never) => Promise<never> }>
type DerivativesPort = Readonly<{
  funding?: Readonly<{ queryFundingRateHistory?: (input: never) => Promise<never>; queryOpenInterestHistory?: (input: never) => Promise<never> }>
  queryFundingRateHistory?: (input: never) => Promise<never>
  queryOpenInterestHistory?: (input: never) => Promise<never>
}>
type FundsLedgerPort = Readonly<{ queryCapitalConditionsSnapshot?: (input: never) => Promise<never> }>
type MarketWatchPort = Readonly<{
  queryCrossAssetSnapshot?: (input: never) => Promise<never>
  getCrossAssetQueryFailure?: () => string | null
  queryMacroMarketSnapshot?: () => never
}>
type MacroResearchPort = Readonly<{
  queryMacroRatesSnapshot?: () => never
  queryMacroHistoryAsOf?: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<never>
}>

let configuredRuntime: CapabilityRuntimePorts | undefined

function readPort<T>(ports: Readonly<{ readPorts: ReadPorts }>, capabilityId: string): T | undefined {
  try {
    return ports.readPorts.get<T>(capabilityId)
  } catch {
    return undefined
  }
}

/**
 * briefing 的运行时出口（§4.1.17 / §4.1.19 / §4.1.20.6）：平台自动装配按 manifest 的
 * `runtime.configure` 调一次，只收统一 `CapabilityRuntimePorts`。
 *
 * 自建自注册（从 `intelligenceModule.ts` 搬入，不改行为）：
 * - 数据目录 `ports.dataDir` 下建日报库/期次/设置/会话链接/事实缓存；
 * - 平台能力走 `ports.*`：`ipc.register`、`jobRuntime`、`notifications.submit`、
 *   `getAppLanguage`、`getTimeZone`、`onSettingsCommitted`、`now`、`log`、`capturePoster`、
 *   `webSearch`、`platformFetch`、`analysisRepository`；
 * - 别的能力读数走 `ports.readPorts.get(...)`（调用时晚取；缺读口按 unavailable/缺口处理，
 *   不造数）；data-sources 的源档案/凭据/源目录从公开入口按 `dataDir` 自建同一文件；
 * - IPC 16 条（12 日报 + 4 期次）经 `ports.ipc.register` 按 `ports.productId` 注册；每期作业经
 *   `wireDailyBriefingJobs` 注册到 `ports.jobRuntime`，时区提交后按 `ports.getTimeZone()` 重排；
 * - 返回 `{ start, dispose }`：`start` 跑 `ensureDailyBriefFactsAtStartup`，`dispose` 退订设置监听。
 */
export function configureBriefingRuntime(ports: CapabilityRuntimePorts | undefined): BriefingRuntimeLifecycle | void {
  if (ports === undefined) {
    configuredRuntime = undefined
    configureBriefingReadPorts(undefined)
    return
  }
  configuredRuntime = ports

  const dataDir = ports.dataDir
  const now = ports.now
  const getLocale = ports.getAppLanguage

  const dailyBriefingAiSettings = createDailyBriefingAiSettingsService({
    store: createDailyBriefingAiSettingsStore(
      createDailyBriefingAiSettingsJsonStorage(join(dataDir, 'daily-briefing-settings.json')),
      now
    )
  })
  const dailyBriefSessionLinks = createDailyBriefSessionLinkStore(join(dataDir, 'daily-brief-sessions.sqlite'))
  const dailyBriefingLanguageSettings = createEditionLanguageSettingsService({
    storage: createEditionLanguageSettingsJsonStorage(join(dataDir, 'daily-briefing-language-settings.json')),
    uiLanguage: getLocale
  })
  const dailyBriefingSettings = createDailyBriefingSettingsService({
    ai: dailyBriefingAiSettings,
    language: dailyBriefingLanguageSettings
  })
  const briefingPeriodsSource = createBriefingPeriodsSource({
    filePath: join(dataDir, 'daily-briefing-periods.json'),
    locale: getLocale,
    legacyPeriodsMigration: {
      readLegacyPeriods: async () => {
        const raw = await createJsonFileStorage<unknown>(join(dataDir, 'daily-briefing-generation-settings.json'), undefined).read()
        return readDailyBriefingPeriodsSettings(raw, now()).periods
      },
      additionalLanguages: async () => (await dailyBriefingLanguageSettings.getSettings()).additional,
      ...(ports.log === undefined ? {} : { log: ports.log })
    },
    editionLocales: async () => {
      const links = await dailyBriefSessionLinks.listBefore(new Date(Date.parse(now()) + 86_400_000).toISOString().slice(0, 10))
      const byPeriod = new Map<string, Set<'zh-CN' | 'en-US'>>()
      for (const link of links) {
        const languages = byPeriod.get(link.periodId) ?? new Set<'zh-CN' | 'en-US'>()
        languages.add(link.locale)
        byPeriod.set(link.periodId, languages)
      }
      return byPeriod
    }
  })

  const profilePath = join(dataDir, 'intelligence-source-profiles.json')
  const freshProfileStore = () =>
    createSourceProfileStore(createProfileJsonStorage(profilePath), sourceCatalogReader, sourceItemReader)
  const credentialStore = createIntelligenceCredentialStore(
    createIntelligenceCredentialJsonStorage(join(dataDir, 'intelligence-credentials.json'))
  )
  const isSourceEnabled = async (sourceId: string): Promise<boolean | undefined> => {
    try {
      return (await (await freshProfileStore()).resolveProfile(sourceId)).enabled
    } catch {
      return undefined
    }
  }

  const credentialsFor = async (sourceId: string) => {
    try {
      const profile = await (await freshProfileStore()).resolveProfile(sourceId)
      return profile.credentialRef ? credentialStore.getByRef(profile.credentialRef) : null
    } catch {
      return null
    }
  }
  const cryptoEtfFlowClient = createCryptoEtfFlowClient({ platformFetch: ports.platformFetch })
  const capitalConditionsHistoryHttp = createCapitalConditionsHttpClient({ platformFetch: ports.platformFetch })

  const analysisRepo = ports.analysisRepository as unknown as Readonly<{
    listConclusions?: (input?: Readonly<{ limit?: number }>) => readonly never[]
    getSummary?: (id: string) => never
    predictionsOfConclusion?: (id: string) => readonly never[]
    getRun?: (id: string) => never
    getSnapshot?: (id: string) => never
    workLogWrites?: BriefingPosterWorkLogWrites
  }>
  const repository: BriefingAnalysisRepository = {
    listConclusions: (input) => {
      try {
        return (analysisRepo.listConclusions?.(input) ?? []) as never
      } catch {
        return []
      }
    },
    getSummary: (id) => { try { return analysisRepo.getSummary?.(id) as never } catch { return undefined } },
    predictionsOfConclusion: (id) => { try { return (analysisRepo.predictionsOfConclusion?.(id) ?? []) as never } catch { return [] } },
    getRun: (id) => { try { return analysisRepo.getRun?.(id) as never } catch { return undefined } },
    getSnapshot: (id) => { try { return analysisRepo.getSnapshot?.(id) as never } catch { return undefined } }
  }

  // `analysisRepository` is a deferred platform port: resolve the write point at call time, not
  // during configure (the product registers the repository after platform assembly starts).
  const workLogWrites: BriefingPosterWorkLogWrites = {
    briefingSaved: (entry) => {
      const writes = analysisRepo.workLogWrites
      if (writes === undefined) {
        ports.log?.('warn', 'briefing.worklog.write-point-missing', { at: now() })
        return false
      }
      return writes.briefingSaved(entry)
    },
    backfillBusinessRows: (kind, entries, window) => {
      const writes = analysisRepo.workLogWrites
      if (writes === undefined) {
        ports.log?.('warn', 'briefing.worklog.write-point-missing', { at: now() })
        return 0
      }
      return writes.backfillBusinessRows(kind, entries, window)
    }
  }

  const { store: dailyBriefingStore, renderPoster: briefingRenderPoster } = createBriefingPosterRuntimeWithWorkLog({
    databasePath: join(dataDir, 'daily-briefings.sqlite'),
    posterDirectory: join(dataDir, 'briefing-posters'),
    productId: ports.productId,
    ...(ports.capturePoster === undefined ? {} : { capture: ports.capturePoster as never }),
    workLogWrites
  })
  // 读口在日报库建好后再绑：当日已列新闻 id 只读同一份 dailyBriefings 存储。
  configureBriefingReadPorts({
    readPorts: ports.readPorts,
    now,
    listedNewsQuery: createDailyBriefingListedNewsQuery({ list: dailyBriefingStore.list, now })
  })

  // 跨能力读口晚绑定：装配完成后调用时才取。缺读口时返回显式 unavailable/undefined，不造数。
  const eventWatchOf = () => readPort<EventWatchPort>({ readPorts: ports.readPorts }, 'event-watch')
  const publicQuery: DailyBriefingPublicQuery = {
    queryFearGreedSnapshot: async (input) => {
      const port = readPort<SentimentPort>({ readPorts: ports.readPorts }, 'sentiment')
      return port?.queryFearGreedSnapshot ? port.queryFearGreedSnapshot(input as never) : Object.freeze({ state: 'unavailable', failureCode: 'fear-greed-query-unavailable' })
    },
    queryFundingRateHistory: async (input) => {
      const port = readPort<DerivativesPort>({ readPorts: ports.readPorts }, 'derivatives')
      const fn = port?.funding?.queryFundingRateHistory ?? port?.queryFundingRateHistory
      return fn ? fn(input as never) : Object.freeze({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
    },
    queryCapitalConditionsSnapshot: async (input) => {
      const port = readPort<FundsLedgerPort>({ readPorts: ports.readPorts }, 'funds-ledger')
      return port?.queryCapitalConditionsSnapshot
        ? port.queryCapitalConditionsSnapshot(input as never)
        : Object.freeze({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
    },
    queryOpenInterestHistory: async (input) => {
      const port = readPort<DerivativesPort>({ readPorts: ports.readPorts }, 'derivatives')
      const fn = port?.funding?.queryOpenInterestHistory ?? port?.queryOpenInterestHistory
      return fn ? fn(input as never) : openInterestUnavailable()
    },
    queryCrossAssetSnapshot: async (input) => {
      const port = readPort<MarketWatchPort>({ readPorts: ports.readPorts }, 'market-watch')
      return port?.queryCrossAssetSnapshot ? port.queryCrossAssetSnapshot(input as never) : undefined
    },
    queryMacroHistoryAsOf: (input) => {
      const port = readPort<MacroResearchPort>({ readPorts: ports.readPorts }, 'macro-research')
      return port?.queryMacroHistoryAsOf?.(input)
    },
    queryMacroRatesSnapshot: () => {
      const port = readPort<MacroResearchPort>({ readPorts: ports.readPorts }, 'macro-research')
      return port?.queryMacroRatesSnapshot?.()
    },
    queryMacroEconomicCalendarMonth: async (input) => {
      const port = eventWatchOf()
      return port?.queryMacroEconomicCalendarMonth
        ? port.queryMacroEconomicCalendarMonth(input) as never
        : Object.freeze({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })
    },
    queryMarketCalendarMonth: (input) => {
      const port = eventWatchOf()
      return (port?.queryMarketCalendarMonth?.(input) ?? Object.freeze({ state: 'unavailable', failureCode: 'query-unavailable' })) as never
    },
    queryMarketCalendarFreshness: async () => {
      const port = eventWatchOf()
      return (port?.queryMarketCalendarFreshness
        ? await port.queryMarketCalendarFreshness()
        : Object.freeze({ state: 'unavailable', failureCode: 'query-unavailable' })) as never
    },
    readUsEquityTradingDayClosures: (years) => {
      const port = eventWatchOf()
      return port?.readUsEquityTradingDayClosures?.(years) as never
    },
    getCrossAssetQueryFailure: () => {
      const port = readPort<MarketWatchPort>({ readPorts: ports.readPorts }, 'market-watch')
      return port?.getCrossAssetQueryFailure?.() ?? null
    }
  }

  const backfillReaders = new Map<string, Readonly<{
    etfHistory: ReturnType<typeof createEtfHistoryAsOf>
    stablecoinHistory: ReturnType<typeof createStablecoinHistoryAsOf>
  }>>()
  const backfillReadersFor = (cutoff: string) => {
    const existing = backfillReaders.get(cutoff)
    if (existing) return existing
    const created = Object.freeze({
      etfHistory: createEtfHistoryAsOf({
        now: () => Date.parse(now()),
        requestWindow: async () => {
          const profile = await (await freshProfileStore()).resolveProfile(cryptoEtfSourcePolicy.sourceId).catch(() => undefined)
          if (!profile?.enabled) return Object.freeze({ state: 'not-configured' as const })
          const credential = profile.credentialRef ? await credentialStore.getByRef(profile.credentialRef) : null
          if (!credential?.apiKey) return Object.freeze({ state: 'not-configured' as const })
          const window = await cryptoEtfFlowClient.readSettledWindow(credential.apiKey)
          const rowsOf = (reading: { days?: readonly { tradingDate: string; netFlowUsd: number }[] } | undefined) =>
            reading?.days?.map(day => ({ date: Date.parse(`${day.tradingDate}T00:00:00.000Z`), changeUsd: day.netFlowUsd }))
          if (window.state === 'available') {
            return Object.freeze({ state: 'available' as const, btc: rowsOf(window.btc), eth: rowsOf(window.eth) })
          }
          if (window.state === 'partial') {
            return Object.freeze({
              state: 'partial' as const,
              ...(window.btc === undefined ? {} : { btc: rowsOf(window.btc) }),
              ...(window.eth === undefined ? {} : { eth: rowsOf(window.eth) })
            })
          }
          return Object.freeze({ state: 'unavailable' as const })
        }
      }),
      stablecoinHistory: createStablecoinHistoryAsOf({
        now: () => Date.parse(now()),
        requestHistory: async () => {
          const profile = await (await freshProfileStore()).resolveProfile(DAILY_BRIEFING_SOURCE_IDS.stablecoin).catch(() => undefined)
          if (!profile?.enabled) return Object.freeze({ state: 'not-configured' as const })
          return capitalConditionsHistoryHttp.requestStablecoinHistoryPayload() as never
        }
      })
    })
    if (backfillReaders.size >= 2) {
      const oldest = backfillReaders.keys().next().value
      if (oldest) backfillReaders.delete(oldest)
    }
    backfillReaders.set(cutoff, created)
    return created
  }
  const backfillFactory = (cutoff: string) => {
    const readers = backfillReadersFor(cutoff)
    return createDailyBriefBackfillExecutor({
      cutoff,
      publicQuery: publicQuery as never,
      etfHistory: async (request) => (await isSourceEnabled(cryptoEtfSourcePolicy.sourceId)) === true
        ? readers.etfHistory.read(request)
        : Object.freeze({ state: 'unavailable' as const, asset: request.asset, asOf: request.asOf, gapCode: 'historical-api-unavailable' as const, detail: 'the ETF source is switched off; the gap stays.' }),
      stablecoinHistory: async (request) => (await isSourceEnabled(DAILY_BRIEFING_SOURCE_IDS.stablecoin)) === true
        ? readers.stablecoinHistory.read(request)
        : Object.freeze({ state: 'unavailable' as const, asOf: request.asOf, gapCode: 'historical-api-unavailable' as const, detail: 'the stablecoin source is switched off; the gap stays.' }),
      now
    })
  }

  const dailyBriefFactEnsure = createDailyBriefFactEnsure({
    backfillFor: backfillFactory,
    cache: createDailyBriefFactEnsureJsonCache(join(dataDir, 'daily-brief-fact-ensure.json')),
    isSourceEnabled,
    declaredSourceIdsForFact: (factId) => declaredSourceIdsForFact(allSources(), factId),
    now
  })

  const briefingCalendar = createBriefingCalendarCommands(() => ports.jobRuntime.listSchedules().map((definition) => definition.id))
  const eventWatchRefreshNow = eventWatchOf()?.calendarCommands?.refreshNow
  if (eventWatchRefreshNow !== undefined) briefingCalendar.bind(eventWatchRefreshNow)

  const source = createDailyBriefingSource({
    repository,
    publicQuery,
    briefEditions: dailyBriefingStore,
    news: {
      query: async (input) => {
        const port = readPort<IntelligencePort>({ readPorts: ports.readPorts }, 'intelligence')
        return port?.queryNewsSentiment ? port.queryNewsSentiment(input as never) : unavailableNewsQuery.query(input)
      }
    },
    profiles: { listProfiles: async () => {
      try {
        return await (await freshProfileStore()).listProfiles()
      } catch {
        return []
      }
    } },
    declaredSourceIdsForFact: (factId) => declaredSourceIdsForFact(allSources(), factId),
    sourceJobIds,
    sourceIssuePolicy: {
      sourceDefinitionOf: (sourceId) => {
        const definition = getIntelligenceSourceDefinition(sourceId)
        return definition === undefined ? undefined : { category: definition.category, displayName: definition.displayName }
      },
      decideSourceIssue: decideSourceIssueWithMacroFreshness as never,
      silenceWindowFor
    },
    sourceStates: () => readIntelligenceRuntimeStateSync(join(dataDir, 'intelligence-runtime-state.json')),
    calendarCommands: briefingCalendar.commands,
    macroWebRead: macroWebReadFromHooks({
      ...(ports.webSearch?.searchWeb === undefined ? {} : { searchWeb: ports.webSearch.searchWeb }),
      ...(ports.webSearch?.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: ports.webSearch.isWebSearchProviderReady })
    }, () => dailyBriefingAiSettings.getView())
  })

  const dailyBriefAgentRunner = createDailyBriefRunnerForRuntime(ports.log)
  const dailyBriefingService = createDailyBriefingService({
    source,
    store: dailyBriefingStore,
    ...briefingNotificationPorts({
      submitNotification: ports.notifications.submit,
      ...(ports.log === undefined ? {} : { log: ports.log })
    }),
    ...(briefingRenderPoster === undefined ? {} : { renderPoster: briefingRenderPoster }),
    ...(dailyBriefAgentRunner ? { agentRunner: dailyBriefAgentRunner } : {}),
    editorialEnabled: async () => (await dailyBriefingAiSettings.getView()).settings.editorialEnabled,
    readiness: createDailyBriefReadinessFor(publicQuery, ports.log === undefined ? {} : { log: ports.log }),
    marketBackfill: currentBriefMarketBackfill,
    generationSettings: async () => (await briefingPeriodsSource.getPeriods())[0]!,
    readPeriods: () => briefingPeriodsSource.getPeriods(),
    backfillFactory,
    coreFactEnsure: async ({ document, cutoff }) =>
      (await dailyBriefFactEnsure.ensure({ document, cutoff, trigger: 'generation' })).document,
    agentAllowedTools: () => resolveBriefingRunAllowedTools({
      getView: () => dailyBriefingAiSettings.getView(),
      ...(ports.webSearch?.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: ports.webSearch.isWebSearchProviderReady })
    })
  })

  const deleteDailyBriefingPeriod = createDailyBriefingPeriodDeletion({
    store: dailyBriefingStore,
    links: dailyBriefSessionLinks
  })
  registerDailyBriefingIpc(
    ports.ipc.register,
    dailyBriefingService,
    dailyBriefingSettings,
    deleteDailyBriefingPeriod,
    briefingPeriodsSource.editor,
    ports.productId
  )

  const rescheduleForDisplayTimeZone = wireDailyBriefingJobs({
    jobRuntime: ports.jobRuntime,
    service: dailyBriefingService,
    getLocale,
    timeZone: ports.getTimeZone,
    periods: briefingPeriodsSource,
    ...(ports.log === undefined ? {} : { log: ports.log }),
    submitNotification: ports.notifications.submit
  })
  const offSettings = ports.onSettingsCommitted?.((change) => {
    if (change.changedKeys.includes('timeZone')) void rescheduleForDisplayTimeZone(ports.getTimeZone())
  })

  return {
    start: async () => {
      await ensureDailyBriefFactsAtStartup({
        store: dailyBriefingStore,
        ensure: dailyBriefFactEnsure.ensure,
        locale: getLocale,
        now
      }).catch(() => undefined)
    },
    dispose: () => {
      offSettings?.()
    }
  }
}

export function briefingRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

/** 已配置的统一端口（未配置返回 undefined）；同包只读取端口，不自己配置。 */
export function configuredBriefingRuntime(): CapabilityRuntimePorts | undefined {
  return configuredRuntime
}
