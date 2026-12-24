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
import { getIntelligenceAdapter } from '../adapters/adapterRegistry'
import { createIntelligenceEventPublisher } from './intelligenceEventPublisher'
import { createMonkeyHandoffStore, monkeyHandoffStorePolicy, type MonkeyHandoffStore } from '../store/monkeyHandoffStore'
import type { MonkeyHandoffRecord, MonkeyHandoffWriteRecord } from '../contracts/monkeyHandoff'
import { intelligenceNewItemQueuedJobIds } from './newItemQueuedJobs'
import { createIntelligenceSquareHotTopicsRuntime } from './squareHotTopicsRuntime'
import { createBloggerFeedReader } from '../x-bloggers/bloggerFeedRead'
import type { BloggerFeedQuery, BloggerFeedView } from '../contracts/bloggerPosts'
import { createIntelligenceReadPort, type IntelligenceReadPort } from '../public-query/intelligenceReadPort'
import { createIntelligenceService } from './intelligenceService'
import { createWorkLogNewsJudgement } from '../news-sentiment/workLogNewsJudgementInjection'
import { readNewsSentimentAutoAnalysis } from '../news-sentiment/newsSentimentAutoAnalysisReader'
import { createNewsSentimentServices } from '../news-sentiment/newsSentimentServices'
import { readNewsAnalysisForItem } from '../analysis/newsAnalysisDetailRead'
import { createMaterialFirstMagnitudeOf, createNewsDetailMagnitudeOf } from '../analysis/analysisNewsPushMagnitudeWiring'
import { readNewsMaterialsOf } from '../store/newsMaterialStore'
import { emptyAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { createNewsSentimentSqliteStore, newsSentimentStoragePolicy } from '../news-sentiment/newsSentimentStore'
import { rebuildNewsSentimentStorage } from '../news-sentiment/newsSentimentStoreRecovery'
import {
  createNewsSentimentSettingsJsonStorage,
  createNewsSentimentSettingsStore
} from '../news-sentiment/newsSentimentSettingsStore'
import { newsSentimentStorageReasonOfMessage, type NewsSentimentStorageReason } from '../contracts/newsSentimentStorage'
import { createSquareHotTopicsJob } from '../square-hot-topics/squareHotTopicsJob'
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
import { createClusterResolverIndex, resolveCluster } from '../judgement/clusterResolver'
import { evaluateImpact } from '../judgement/impactRules/impactRuleEngine'
import { classifyParsedIntelligence, enrichDraftWithClassification, SOURCE_CLASSIFIER_VERSION } from '../judgement/sourceClassifiers/classifyParsedIntelligence'
import {
  mergeProcessingLabels,
  parseProcessingLabels,
  resolveIsBackfillLabel,
  sanitizeIntelligenceText,
  serializeProcessingLabels
} from '../judgement/intelligenceItemLabels'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'
import type { NewsSentimentQuery } from '../schema/newsSentiment'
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
  /** 申猴 → 辰龙 交接记录库（独立 SQLite；打不开时 undefined，读写显式失败）。 */
  monkeyHandoffStore: MonkeyHandoffStore | undefined
  /** 唯一写入出口：确定性 upsert（同 eventKey 幂等升级）→ 发布最小指针事件。 */
  upsertMonkeyHandoff: (input: MonkeyHandoffWriteRecord) => Promise<MonkeyHandoffRecord>
  storageReason: () => NewsSentimentStorageReason | undefined
  readPort: IntelligenceReadPort
  reads: {
    listItems: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listItems']>
    readItem: ReturnType<typeof createRuntimeNewsItemReader>
    listRevisions: () => ReturnType<ReturnType<typeof createIntelligencePipeline>['listRevisions']>
    latestNewsSentiment: (itemId: string, asOf: string) => ReturnType<NewsSentimentStore['getLatestSentiment']>
    queryNewsSentiment?: { query: (input: NewsSentimentQuery) => Promise<unknown> }
    readBloggerFeed: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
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
  const readBloggerFeed = createBloggerFeedReader({
    rawRecordStore,
    resolveDefinition: () => getIntelligenceSourceDefinition('x-bloggers'),
    resolveProfile: async () => {
      try {
        return await profileStore.resolveProfile('x-bloggers')
      } catch {
        return undefined
      }
    },
    now: ports.now ?? (() => new Date().toISOString())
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
      createClusterResolverIndex,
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
    queuedJobsForNewItems: intelligenceNewItemQueuedJobIds()
  }
  const eventPublisher = ports.eventBusRuntime === undefined
    ? undefined
    : createIntelligenceEventPublisher(ports.eventBusRuntime, ports.productId)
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
    ...(eventPublisher === undefined ? {} : { eventPublisher }),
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
  const clock = ports.now ?? (() => new Date().toISOString())
  let monkeyHandoffStore: MonkeyHandoffStore | undefined
  try {
    monkeyHandoffStore = createMonkeyHandoffStore(join(dataDir, monkeyHandoffStorePolicy.fileName), { now: clock })
  } catch (error) {
    ports.log?.('error', 'monkey-handoff-store-open-failed', {
      error: error instanceof Error ? error.message : String(error)
    })
    monkeyHandoffStore = undefined
  }
  const upsertMonkeyHandoff = async (input: MonkeyHandoffWriteRecord): Promise<MonkeyHandoffRecord> => {
    if (monkeyHandoffStore === undefined) throw new Error('monkey-handoff-store-unavailable')
    const record = monkeyHandoffStore.upsert(input)
    if (eventPublisher !== undefined) await eventPublisher.publishMonkeyHandoff(record)
    return record
  }
  const newsJudgementOf = createWorkLogNewsJudgement({
    storeOf: () => newsSentimentStore,
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  let pieces: ReturnType<typeof createNewsSentimentServices> | undefined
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
    readNewsAnalysis: async (itemId) => {
      const language = await getAppLanguage()
      const materialStore = pieces?.newsMaterialStore
      return readNewsAnalysisForItem({
        repository: ports.analysisRepository as never,
        judgementOf: newsJudgementOf as never,
        magnitudeOf: createMaterialFirstMagnitudeOf(
          materialStore,
          createNewsDetailMagnitudeOf(() => newsSentimentStore as never)
        ),
        ...(materialStore === undefined
          ? {}
          : { materialsOf: (id: string) => readNewsMaterialsOf(materialStore, id) }),
        vocabulary: emptyAnalysisModelVocabulary,
        language
      }, itemId)
    },
    dataDir
  })
  pieces = newsSentimentStore === undefined ? undefined : assembleNewsSentiment(newsSentimentStore)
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
  const { squareHotTopicsJob, readPatrol, readBoard } = createIntelligenceSquareHotTopicsRuntime({
    dataDir,
    jobRuntime: ports.jobRuntime,
    ...(ports.log === undefined ? {} : { log: ports.log }),
    ...(ports.readPlatformPage === undefined ? {} : { readPlatformPage: ports.readPlatformPage }),
    structuredModelInvocation: ports.structuredModelInvocation,
    profileStore,
    getNewsSentimentSettings: () => newsSentimentSettingsStore.getSettings(),
    getTimeZone,
    upsertMonkeyHandoff,
    readBloggerFeed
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
      readPatrol,
      readBoard
    },
    queries: readPort,
    bloggerFeed: readBloggerFeed,
    enqueuePipelineJobs: async (jobIds, payload) => {
      await enqueueIntelligencePipelineJobs(ports.jobRuntime, jobIds, payload === undefined ? {} : { ...payload }, {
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
    monkeyHandoffStore,
    upsertMonkeyHandoff,
    storageReason: () => storageReason,
    readPort,
    reads: {
      listItems: () => pipeline.listItems(),
      readItem,
      listRevisions: () => pipeline.listRevisions(),
      latestNewsSentiment,
      queryNewsSentiment,
      readBloggerFeed,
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
