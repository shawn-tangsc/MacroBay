import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'
import {
  buildSourceCoverage,
  contentAddressedPayloadPolicy,
  createIntelligenceCredentialJsonStorage,
  createIntelligenceCredentialStore,
  createIntelligenceFetchText,
  createCredentialedProviderProbes,
  createIntelligencePipeline,
  createIntelligenceRuntimeStateHistoryJsonStorage,
  createIntelligenceRuntimeStateJsonStorage,
  createIntelligenceTranslationJsonStorage,
  createIntelligenceSourcesService,
  createIntelligenceTranslationService,
  enqueueIntelligencePipelineJobs,
  createProfileJsonStorage,
  createRawRecordJsonStorage,
  createRawRecordStore,
  createSourceProfileStore,
  executeIntelligenceFetchTarget,
  readPayload as readContentAddressedPayload,
  readIntelligenceRuntimeStateHistorySync,
  readIntelligenceRuntimeStateSync,
  probeSourceConnection,
  projectJobRegistration,
  readRawRecordSnapshotSync,
  resolvePayloadDirectory,
  writeVerifiedPayload,
  type IntelligencePipelineBindings,
  type IntelligenceSourcesService,
  type SourceProfileStore
} from '@capabilities/data-sources'
import {
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions,
  sourceCatalogReader,
  sourceItemReader
} from '@capabilities/data-sources/browser'
import { syncSourceOwnedJobSchedules } from '@capabilities/market-watch'
import { createMarketEventJsonStorage, createMarketEventStore } from '@capabilities/event-watch'
import {
  sentimentOnSourceEnabledChanged,
  sentimentOptionSkewProbe
} from '@capabilities/sentiment'
import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'

import { getIntelligenceAdapter } from '../adapters/adapterRegistry'
import { createIntelligenceEventPublisher } from './intelligenceEventPublisher'
import { createIntelligenceReadPort, type IntelligenceReadPort } from '../public-query/intelligenceReadPort'
import { createIntelligenceService } from './intelligenceService'
import { createWorkLogNewsJudgement } from '../news-sentiment/workLogNewsJudgementInjection'
import { readNewsSentimentAutoAnalysis } from '../news-sentiment/newsSentimentAutoAnalysisReader'
import { createNewsSentimentServices } from '../news-sentiment/newsSentimentServices'
import { createNewsSentimentLocalAsk } from '../news-sentiment/newsSentimentLocalAsk'
import { createNewsSentimentSqliteStore, newsSentimentStoragePolicy } from '../news-sentiment/newsSentimentStore'
import { rebuildNewsSentimentStorage } from '../news-sentiment/newsSentimentStoreRecovery'
import {
  createNewsSentimentSettingsJsonStorage,
  createNewsSentimentSettingsStore
} from '../news-sentiment/newsSentimentSettingsStore'
import { newsSentimentStorageReasonOfMessage, type NewsSentimentStorageReason } from '../contracts/newsSentimentStorage'
import { createSquareHotTopicsStore, squareHotTopicsStoragePolicy } from '../square-hot-topics/squareHotTopicsStore'
import { createSquareHotTopicsCollector } from '../square-hot-topics/squareHotTopicsCollector'
import { createSquareHotTopicsJob, SQUARE_HOT_TOPICS_SOURCE_ID } from '../square-hot-topics/squareHotTopicsJob'
import {
  processSquareHotTopicsBatch,
  type SquareHotTopicsAskPort
} from '../square-hot-topics/squareHotTopicsProcessing'
import {
  runSquareHotTopicsDailySummary,
  runSquareHotTopicsPatrol
} from '../square-hot-topics/squareHotTopicsPatrolRun'
import { setSquareHotTopicsReader } from '../square-hot-topics/squareHotTopicsTool'
import { buildAnalysisTaskMessages } from '../analysis/analysisTaskMessage'
import { INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import { createIntelligencePipelineJsonStorage, readIntelligencePipelineSnapshotSync } from '../store/intelligencePipelineStateStorage'
import { createRuntimeNewsItemReader } from '../store/pipelineSnapshotNewsItemReader'
import type { NewsSentimentStore } from '../news-sentiment/newsSentimentStore'
import { buildAssessmentFromImpacts, buildNeutralAssessment } from '../judgement/buildAssessmentFromImpacts'
import {
  DEFAULT_AGGREGATE_SCOPES,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  mapImpactHorizonToSentimentHorizon
} from '../judgement/buildSentimentSignals'
import { aggregateSentimentSignals } from '../judgement/sentimentScoring'
import { resolveCluster } from '../judgement/clusterResolver'
import { evaluateImpact } from '../judgement/impactRules/impactRuleEngine'
import { classifyParsedIntelligence, enrichDraftWithClassification, SOURCE_CLASSIFIER_VERSION } from '../judgement/sourceClassifiers/classifyParsedIntelligence'
import {
  mergeProcessingLabels,
  parseProcessingLabels,
  resolveIsBackfillLabel,
  sanitizeIntelligenceText,
  serializeProcessingLabels
} from '../judgement/intelligenceItemLabels'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../settings/newsSourcesModel'
import type { NewsSentimentQuery } from '../schema/newsSentiment'
import type { PlatformPageRead } from '../square-hot-topics/squareHotTopicsCollector'
import type { IntelligenceIpcServicePorts } from '../ipc/registerIntelligenceIpc'
import { resolveNewsSentimentModel } from '../news-sentiment/newsSentimentSettings'
import type { NewsSentimentSettings } from '../schema/newsSentiment'

export type IntelligenceSelfPorts = Pick<
  CapabilityRuntimePorts,
  | 'productId' | 'dataDir' | 'now' | 'newId' | 'log' | 'jobRuntime' | 'workerRuntime' | 'eventBusRuntime'
  | 'ipc' | 'notifications' | 'platformFetch' | 'structuredModelInvocation' | 'analysisRepository'
  | 'readPorts' | 'webSearch' | 'webEvidence' | 'readPlatformPage' | 'getAppLanguage' | 'getTimeZone' | 'getProviderState'
>

export type IntelligenceSelfRuntime = Readonly<{
  pipeline: ReturnType<typeof createIntelligencePipeline>
  /** 舆情正文补全与评分作业的依赖（每次现取，库重建后仍指向新服务）。 */
  newsSentimentJobs: () => Readonly<{
    enrichItems: (input: { itemIds?: string[]; limit?: number }) => Promise<Readonly<{
      processed: number; available: number; tooShort: number; failed: number; skipped: number
    }>>
    scoreItems: (input: { itemIds?: string[]; limit?: number; rebuild?: boolean; suppressArrivalNotices?: boolean }) => Promise<Readonly<{
      processed: number; model: number; rules: number; skipped: number; unjudged: number
    }>>
  }> | undefined
  service: ReturnType<typeof createIntelligenceService>
  sourcesService: IntelligenceSourcesService
  profileStore: SourceProfileStore
  newsStore: () => NewsSentimentStore | undefined
  storageReason: () => NewsSentimentStorageReason | undefined
  readPort: IntelligenceReadPort
  reads: {
    listItems: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listItems']>
    readItem: ReturnType<typeof createRuntimeNewsItemReader>
    listRevisions: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listRevisions']>
    latestNewsSentiment: (itemId: string, asOf: string) => ReturnType<NewsSentimentStore['getLatestSentiment']>
    queryNewsSentiment?: { query: (input: NewsSentimentQuery) => Promise<unknown> }
    newsJudgementOf: (itemId: string) => ReturnType<ReturnType<typeof createWorkLogNewsJudgement>>
    evidence: IntelligenceReadPort
    getSourceHealth: IntelligenceReadPort['getSourceHealth']
  }
  ipc: IntelligenceIpcServicePorts
  squareHotTopicsJob?: ReturnType<typeof createSquareHotTopicsJob>
  /** 供装配层注册缓存/保留期时复用的同一份实例（不新建第二份）。 */
  translationService: ReturnType<typeof createIntelligenceTranslationService>
  rawRecordStore: ReturnType<typeof createRawRecordStore>
  /** 带凭据的取文出口：日历/宏观能力经读口复用同一份 profile/credential 存储，不另建一套。 */
  fetchText: (url: string, sourceId: string) => Promise<string>
}>

function newsSentimentReasonOf(error: unknown): NewsSentimentStorageReason {
  return newsSentimentStorageReasonOfMessage(error instanceof Error ? error.message : String(error))
}

export function createIntelligenceSelfRuntime(ports: IntelligenceSelfPorts): IntelligenceSelfRuntime {
  const dataDir = ports.dataDir
  const getTimeZone = ports.getTimeZone ?? (() => 'UTC')
  const getAppLanguage = ports.getAppLanguage ?? (async () => 'zh-CN' as const)
  const profileStore: SourceProfileStore = createSourceProfileStore(
    createProfileJsonStorage(join(dataDir, 'intelligence-source-profiles.json')),
    sourceCatalogReader,
    sourceItemReader
  )
  const rawRecordStorage = createRawRecordJsonStorage(join(dataDir, 'intelligence-raw-records.json'))
  const payloadDirectory = resolvePayloadDirectory('generic-intelligence', dataDir)
  if (payloadDirectory !== undefined) {
    try { mkdirSync(payloadDirectory, { recursive: true }) } catch { /* payload externalization is best-effort */ }
  }
  const rawRecordStore = createRawRecordStore({
    storage: rawRecordStorage,
    snapshot: readRawRecordSnapshotSync(join(dataDir, 'intelligence-raw-records.json')),
    ...(payloadDirectory === undefined ? {} : { payloadDirectory, writeVerifiedPayload }),
    ...(payloadDirectory === undefined ? {} : {
      readPayload: ({ fileRef, expectedHash }: Readonly<{ fileRef: string; expectedHash?: string }>) => {
        const read = readContentAddressedPayload({
          directory: payloadDirectory,
          fileRef,
          ...(expectedHash === undefined ? {} : { expectedHash })
        })
        return read.state === 'found' ? { state: 'found' as const, body: read.body } : read
      }
    }),
    ...(payloadDirectory === undefined ? {} : {
      deletePayload: (fileRef: string) => {
        try {
          const target = join(payloadDirectory, fileRef)
          const bytes = statSync(target).size
          unlinkSync(target)
          return bytes
        } catch { return undefined }
      },
      listPayloadFiles: () => {
        try { return readdirSync(payloadDirectory).filter((name) => contentAddressedPayloadPolicy.filePattern.test(name)) }
        catch { return undefined }
      }
    })
  })
  const credentialStore = createIntelligenceCredentialStore(
    createIntelligenceCredentialJsonStorage(join(dataDir, 'intelligence-credentials.json'))
  )
  const fetchText = createIntelligenceFetchText({ profileStore, credentialStore, catalog: sourceCatalogReader })
  const fetchMetricTarget = (target: Parameters<typeof executeIntelligenceFetchTarget>[0], sourceId: string) =>
    executeIntelligenceFetchTarget(target, sourceId, { profileStore, credentialStore, catalog: sourceCatalogReader })
  const bindings: IntelligencePipelineBindings = {
    productId: ports.productId,
    judgement: {
      newsSentimentSourceIds: NEWS_SENTIMENT_SOURCE_IDS,
      sourceClassifierVersion: SOURCE_CLASSIFIER_VERSION,
      defaultAggregateScopes: DEFAULT_AGGREGATE_SCOPES,
      parseProcessingLabels,
      serializeProcessingLabels,
      mergeProcessingLabels,
      resolveIsBackfillLabel,
      classifyParsedIntelligence,
      enrichDraftWithClassification,
      resolveCluster,
      evaluateImpact,
      buildAssessmentFromImpacts,
      buildNeutralAssessment,
      mapImpactHorizonToSentimentHorizon,
      buildSentimentSignalFromImpact,
      buildSentimentSignalFromAssessment,
      aggregateSentimentSignals,
      createEmptySnapshot: () => ({
        items: [], clusters: [], revisions: [], assessments: [], sentimentSignals: [],
        sentimentAggregates: [], metricEvents: [], impacts: [], updatedAt: new Date().toISOString()
      })
    },
    resolveSourceDefinition: getIntelligenceSourceDefinition,
    getAdapter: getIntelligenceAdapter,
    catalogReader: sourceCatalogReader,
    sourceItems: sourceItemReader,
    queuedJobsForNewItems: [`${ports.productId}.normalizeRawRecords`]
  }
  const pipelineStatePath = join(dataDir, 'intelligence-pipeline-state.json')
  const pipeline = createIntelligencePipeline({
    bindings,
    profileStore,
    rawRecordStore,
    fetchText,
    fetchMetricTarget,
    snapshot: readIntelligencePipelineSnapshotSync(pipelineStatePath),
    stateStorage: createIntelligencePipelineJsonStorage(pipelineStatePath),
    runtimeStateSnapshot: readIntelligenceRuntimeStateSync(join(dataDir, 'intelligence-runtime-state.json')),
    runtimeStateStorage: createIntelligenceRuntimeStateJsonStorage(join(dataDir, 'intelligence-runtime-state.json')),
    runtimeStateHistorySnapshot: readIntelligenceRuntimeStateHistorySync(join(dataDir, 'intelligence-runtime-state-history.json')),
    runtimeStateHistoryStorage: createIntelligenceRuntimeStateHistoryJsonStorage(join(dataDir, 'intelligence-runtime-state-history.json')),
    ...(ports.eventBusRuntime === undefined ? {} : { eventPublisher: createIntelligenceEventPublisher(ports.eventBusRuntime, ports.productId) }),
    ...(ports.notifications === undefined ? {} : {
      clearAlarmByIdentity: async (input: Readonly<{ eventTypeId: string; dedupeVars: Readonly<Record<string, string>> }>) => {
        ports.notifications?.clearAlarmByIdentity(input as never)
      }
    })
  })

  const translationStorage = createIntelligenceTranslationJsonStorage({
    settingsPath: join(dataDir, 'intelligence-translation-settings.json'),
    recordsPath: join(dataDir, 'intelligence-translation-records.json'),
    appLanguage: getAppLanguage
  })
  const translationService = createIntelligenceTranslationService({
    storage: translationStorage,
    pipeline,
    jobRuntime: ports.jobRuntime,
    structuredModelInvocation: ports.structuredModelInvocation,
    getAppLanguage,
    productId: ports.productId,
    getSourceDefinition: getIntelligenceSourceDefinition,
    sanitizeText: sanitizeIntelligenceText
  })

  const newsSentimentSettingsStore = createNewsSentimentSettingsStore(
    createNewsSentimentSettingsJsonStorage(join(dataDir, 'intelligence-news-sentiment-settings.json'))
  )
  const newsSentimentFilePath = join(dataDir, newsSentimentStoragePolicy.fileName)
  let storageReason: NewsSentimentStorageReason | undefined
  let newsSentimentStore: NewsSentimentStore | undefined
  try {
    newsSentimentStore = createNewsSentimentSqliteStore(newsSentimentFilePath)
  } catch (error) {
    storageReason = newsSentimentReasonOf(error)
    newsSentimentStore = undefined
  }
  const assembleNewsSentiment = (store: NewsSentimentStore) => createNewsSentimentServices(store, {
    pipeline,
    settingsStore: newsSentimentSettingsStore,
    invoke: ports.structuredModelInvocation.invoke,
    ...(ports.structuredModelInvocation.invokeText === undefined ? {} : { invokeText: ports.structuredModelInvocation.invokeText }),
    getAppLanguage,
    profileStore,
    hooks: {
      ...(ports.webSearch?.searchWeb === undefined ? {} : { searchWeb: ports.webSearch.searchWeb }),
      ...(ports.getProviderState === undefined ? {} : { getProviderState: ports.getProviderState }),
      ...(ports.notifications === undefined ? {} : { submitNotification: ports.notifications.submit }),
      getTimeZone
    },
    readAutoAnalysis: readNewsSentimentAutoAnalysis,
    dataDir
  })
  let pieces = newsSentimentStore === undefined ? undefined : assembleNewsSentiment(newsSentimentStore)
  let currentQuery = pieces?.query
  let currentScoring = pieces?.scoring
  const readNewsSentimentSettings = async () => {
    const settings = await newsSentimentSettingsStore.getSettings()
    return { settings, resolution: resolveNewsSentimentModel({ settings }) }
  }
  const newsSentimentSettings = {
    get: readNewsSentimentSettings,
    save: async (patch: Partial<NewsSentimentSettings>) => {
      await newsSentimentSettingsStore.save(patch)
      return readNewsSentimentSettings()
    }
  }
  const rebuildStorage = (): Readonly<{ quarantinedCopy?: string }> => {
    if (newsSentimentStore !== undefined) {
      newsSentimentStore.clearAll()
      return {}
    }
    const rebuilt = rebuildNewsSentimentStorage(newsSentimentFilePath)
    newsSentimentStore = rebuilt.store
    pieces = assembleNewsSentiment(rebuilt.store)
    currentQuery = pieces.query
    currentScoring = pieces.scoring
    return rebuilt.quarantinedCopy ? { quarantinedCopy: rebuilt.quarantinedCopy } : {}
  }
  const squareHotTopicsStore = createSquareHotTopicsStore(join(dataDir, squareHotTopicsStoragePolicy.fileName))
  const squareHotTopicsCollector = createSquareHotTopicsCollector({
    readPage: ports.readPlatformPage as PlatformPageRead | undefined,
    now: () => new Date().toISOString(),
    publish: (capture) => squareHotTopicsStore.replaceCapture(capture)
  })
  const hotTopicsInvocation = createAnalysisInvocation({
    resolveRuntime: async () => resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_AGENT_ID),
    timeoutMs: 90_000,
    buildTaskMessages: buildAnalysisTaskMessages
  })
  const askLocal = createNewsSentimentLocalAsk({
    getSettings: () => newsSentimentSettingsStore.getSettings(),
    ...(ports.structuredModelInvocation.invokeText === undefined ? {} : {
      invokeText: async (request) => {
        const result = await ports.structuredModelInvocation.invokeText!(request)
        if (!result.ok) return { ok: false as const, errorCode: result.errorCode }
        return 'text' in result ? { ok: true as const, text: result.text } : { ok: false as const, errorCode: 'model-unavailable' }
      }
    })
  })
  const askAgent: SquareHotTopicsAskPort = async (messages) => {
    const result = await hotTopicsInvocation.invokeText({
      taskId: `square-hot-topics:${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      messages: messages.map((message) => ({ role: message.role, content: message.content })),
      timeoutMs: 90_000
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, code: result.errorCode }
  }
  const squareHotTopicsJob = createSquareHotTopicsJob({
    productId: ports.productId,
    jobRuntime: ports.jobRuntime,
    collect: () => squareHotTopicsCollector.collect(),
    process: async () => {
      const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) =>
        ports.log?.(level, message, fields)
      const notRequested: SquareHotTopicsAskPort = async () => ({ ok: false, code: 'not-requested' })
      const processed = await processSquareHotTopicsBatch({
        store: squareHotTopicsStore,
        askLocal,
        askAgent: notRequested,
        now: () => new Date().toISOString(),
        log
      })
      await runSquareHotTopicsPatrol({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        log,
        ...(processed.localFailure === undefined ? {} : { localModelFailure: processed.localFailure })
      })
      await runSquareHotTopicsDailySummary({
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        timeZone: getTimeZone(),
        log
      })
    },
    isEnabled: async () => (await profileStore.resolveProfile(SQUARE_HOT_TOPICS_SOURCE_ID))?.enabled === true,
    log: (entry) => ports.log?.(entry.level, entry.message, entry.fields),
    catchUpDue: () => {
      const latest = squareHotTopicsStore.readLatest(new Date().toISOString())
      return latest === undefined || latest.stale
    }
  })
  squareHotTopicsJob.start()
  void (async () => {
    try { await squareHotTopicsJob.sync() } catch { /* sync 自己已经写过 detail 日志 */ }
    try { await squareHotTopicsJob.catchUp() } catch (error) {
      ports.log?.('warn', 'Square hot topics catch-up failed', {
        marker: 'mi.square-hot-topics.capture',
        state: 'failed',
        reason: error instanceof Error ? error.name : 'Error'
      })
    }
  })()
  setSquareHotTopicsReader((now) => squareHotTopicsStore.readLatest(now))
  const readPatrol = () => ({
    rounds: squareHotTopicsStore.listPatrolRounds().map((round) => {
      let change: { newTopics: string[]; dropped: string[]; surges: string[] } = { newTopics: [], dropped: [], surges: [] }
      try {
        const parsed = JSON.parse(round.changeJson) as Partial<typeof change>
        change = {
          newTopics: Array.isArray(parsed.newTopics) ? parsed.newTopics : [],
          dropped: Array.isArray(parsed.dropped) ? parsed.dropped : [],
          surges: Array.isArray(parsed.surges) ? parsed.surges : []
        }
      } catch { change = { newTopics: [], dropped: [], surges: [] } }
      return {
        at: round.at,
        change,
        agentCalled: round.agentCalled,
        ...(round.interpretation === undefined ? {} : { interpretation: round.interpretation }),
        postWorthySnapshot: round.postWorthySnapshot,
        ...(round.failureCode === undefined ? {} : { failureCode: round.failureCode })
      }
    }),
    dailySummaries: squareHotTopicsStore.listDailySummaries()
  })

  const readPort = createIntelligenceReadPort({
    pipeline,
    sourceCoveragePolicy: {
      isSourceStale: (input) => Date.parse(input.asOf) - Date.parse(input.lastSuccessAt) > 6 * 3_600_000,
      isRetiredSource: () => false
    }
  })
  const sourcesService = createIntelligenceSourcesService({
    productId: ports.productId,
    profileStore,
    pipeline,
    jobRuntime: ports.jobRuntime,
    ...(ports.workerRuntime === undefined ? {} : { workerRuntime: ports.workerRuntime }),
    credentialStore,
    probeConnection: (config, probeDeps) => probeSourceConnection(config, {
      getAdapter: sourceId => getIntelligenceAdapter(sourceId),
      catalog: sourceCatalogReader,
      isMacroSource: sourceId => getIntelligenceSourceDefinition(sourceId)?.intelligenceLayer === 'macro',
      resolveMacroProbeTarget: () => undefined
    }, probeDeps),
    credentialedProviderProbes: createCredentialedProviderProbes({
      ...(ports.platformFetch === undefined ? {} : { platformFetch: ports.platformFetch })
    }),
    onSourceEnabledChanged: (sourceId) => { sentimentOnSourceEnabledChanged(sourceId) },
    syncSourceOwnedSchedules: input => syncSourceOwnedJobSchedules(input),
    hasAdapter: sourceId => Boolean(getIntelligenceAdapter(sourceId)),
    projectJobRegistration
  })
  sourcesService.setSourceConnectionProbe('deribit-options', async () => {
    const probe = sentimentOptionSkewProbe()
    const outcome = probe === undefined ? undefined : await probe()
    return { ok: outcome?.state === 'available' }
  })
  const marketEventStore = createMarketEventStore(
    createMarketEventJsonStorage(join(dataDir, 'market-events.json'))
  )
  const service = createIntelligenceService({
    marketEventStore,
    pipeline,
    sourcesService,
    translationService,
    sourceCatalog: { list: listIntelligenceSourceDefinitions, get: getIntelligenceSourceDefinition },
    buildSourceCoverage: (input) => buildSourceCoverage({ profileById: input.profileById, pipeline: input.pipeline })
  })
  const newsJudgementOf = createWorkLogNewsJudgement({
    storeOf: () => newsSentimentStore,
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  const latestNewsSentiment = (itemId: string, asOf: string) => newsSentimentStore?.getLatestSentiment(itemId, asOf)
  const readItem = createRuntimeNewsItemReader({
    dataDir,
    now: ports.now,
    pipeline,
    latestNewsSentiment
  })
  const queryNewsSentiment = {
    query: async (input: NewsSentimentQuery) => {
      if (currentQuery === undefined) {
        throw new Error(`news-sentiment-storage-unavailable:${storageReason ?? 'unavailable'}`)
      }
      return currentQuery.query(input)
    }
  }
  const ipc: IntelligenceIpcServicePorts = {
    service: () => service,
    newsSentiment: {
      get query() {
        return currentQuery === undefined ? undefined : {
          query: (input: NewsSentimentQuery) => currentQuery!.query(input),
          getItem: (input: Readonly<{ itemId: string; asOf: string }>) => currentQuery!.getItem(input)
        }
      },
      settings: {
        get: () => newsSentimentSettings.get(),
        save: (patch) => newsSentimentSettings.save(patch as Partial<NewsSentimentSettings>)
      },
      rebuildStorage,
      get scoring() { return currentScoring },
      readPatrol
    },
    queries: readPort,
    enqueuePipelineJobs: async (jobIds, payload) => {
      await enqueueIntelligencePipelineJobs(ports.jobRuntime, jobIds, payload === undefined ? {} : { ...payload }, {
        productId: ports.productId,
        titleOf: (handlerId) => `Intelligence ${handlerId.split('.').pop() ?? handlerId}`
      })
    }
  }
  const newsSentimentJobs = () => pieces === undefined ? undefined : {
    enrichItems: pieces.enrichment.enrichItems,
    scoreItems: pieces.scoring.scoreItems
  }
  return {
    pipeline,
    newsSentimentJobs,
    service,
    sourcesService,
    translationService,
    profileStore,
    newsStore: () => newsSentimentStore,
    storageReason: () => storageReason,
    readPort,
    reads: {
      listItems: () => pipeline.listItems(),
      readItem,
      listRevisions: () => pipeline.listRevisions(),
      latestNewsSentiment,
      queryNewsSentiment,
      newsJudgementOf,
      evidence: readPort,
      getSourceHealth: readPort.getSourceHealth
    },
    ipc,
    squareHotTopicsJob,
    rawRecordStore,
    fetchText
  }
}
