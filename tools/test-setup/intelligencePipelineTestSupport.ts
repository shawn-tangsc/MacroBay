/**
 * 测试用装配助手：原产品壳 `application/intelligencePipeline.ts`、`intelligenceSourcesService.ts`、
 * `intelligenceSourceConnectivity.ts` 删除后，单测仍需同一组注入值（产品 id、判读端口、适配器、
 * 跨能力探针表、连接探测端口）。只给测试用；生产装配在
 * `products/crypto/service/intelligence/intelligenceModuleStores.ts`。
 */
import type { RuntimeStateRecord } from '@platform/jobs'
import {
  createCredentialedProviderProbes,
  createIntelligencePipeline as createPipelineBase,
  createIntelligenceSourcesService as createSourcesServiceBase,
  createSourceRequestGovernanceQueue,
  probeSourceConnection,
  projectJobRegistration,
  type CredentialedProviderProbeSource,
  type IntelligencePipeline as CapabilityIntelligencePipeline,
  type IntelligencePipelineBindings,
  type IntelligencePipelineHealth,
  type IntelligenceRuntimeStateHistoryStorage,
  type IntelligenceRuntimeStateStorage,
  type IntelligenceSourcesService as BaseSourcesService,
  type IntelligenceSourcesServiceDeps as BaseSourcesServiceDeps,
  type MetricFetchTarget,
  type RawRecordStore,
  type SourceCollectionResult,
  type SourceConnectionProbeDeps,
  type SourceConnectionTestResult,
  type SourceIssueNotifier,
  type SourceProfileStore
} from '@capabilities/data-sources'
import {
  getIntelligenceAdapter,
  aggregateSentimentSignals,
  buildAssessmentFromImpacts,
  buildNeutralAssessment,
  buildSentimentSignalFromAssessment,
  buildSentimentSignalFromImpact,
  classifyParsedIntelligence,
  createEmptyIntelligencePipelineSnapshot,
  enrichDraftWithClassification,
  evaluateImpact,
  mapImpactHorizonToSentimentHorizon,
  mergeProcessingLabels,
  parseProcessingLabels,
  createClusterResolverIndex,
  resolveCluster,
  resolveIsBackfillLabel,
  serializeProcessingLabels,
  DEFAULT_AGGREGATE_SCOPES,
  NEWS_SENTIMENT_SOURCE_IDS,
  SOURCE_CLASSIFIER_VERSION,
  type IntelligenceAssessment,
  type IntelligenceEventCluster,
  type IntelligenceEventPublisher,
  type IntelligenceImpact,
  type IntelligenceItem,
  type IntelligencePipelineSnapshot,
  type IntelligencePipelineStateStorage,
  type IntelligenceSentimentAggregate,
  type MetricIntelligenceEvent,
  type SentimentSignalInput
} from '@capabilities/intelligence'
import {
  isSafeRealMarketApiKey,
  isSafeTwelveDataApiKey,
  macroMarketPolicy,
  probeRealMarketApiConnection,
  probeTwelveDataConnection,
  realMarketApiConnectionProbePolicy,
  syncSourceOwnedJobSchedules
} from '@capabilities/market-watch'
import {
  fredRatesConnectionProbePolicy,
  isSafeFredRatesApiKey,
  probeFredRatesConnection,
  resolveMacroProbeTarget
} from '@capabilities/macro-research'
import { isMacroSourceId } from '@capabilities/macro-research/browser'
import { cryptoEtfSourcePolicy, probeCryptoEtfConnection } from '@capabilities/funds-ledger'
import type { IntelligenceSourceConfig } from '@capabilities/data-sources'
import {
  getIntelligenceSourceDefinition,
  sourceCatalogReader as productSourceCatalogReader,
  sourceItemReader as productSourceItemReader
} from '@capabilities/data-sources/browser'

export { EMPTY_SOURCE_COLLECTION_COUNTS, createDefaultProfileForDefinition } from '@capabilities/data-sources'
export { createRawRecordStore } from '@capabilities/data-sources'
export type { IntelligencePipelineHealth } from '@capabilities/data-sources'
export type { SourceCollectionCounts, SourceCollectionResult } from '@capabilities/data-sources'

export type IntelligencePipeline = {
  collectSource: (input: { sourceId: string; runId: string; fixtureText?: string }) => Promise<SourceCollectionResult>
  normalizeRawRecords: (input: { sourceId?: string; limit?: number }) => Promise<{
    processedCount: number
    failedCount: number
    staleNewsCount: number
    staleReceivedCount: number
    queuedJobs: string[]
    newItemIds: string[]
    backfillItemIds: string[]
  }>
  assessChangedItems: (input: { itemIds?: string[] }) => Promise<{ assessmentCount: number; failedCount: number }>
  retryItemAssessment: (input: { itemId: string }) => Promise<{ assessmentCount: number; failedCount: number }>
  refreshSentimentAggregates: (input: {
    scopeKey?: string
    horizon?: SentimentSignalInput['horizon']
    itemIds?: string[]
  }) => Promise<{ aggregateCount: number }>
  getHealth: (sourceId: string) => IntelligencePipelineHealth | undefined
  listItems: () => IntelligenceItem[]
  listClusters: () => IntelligenceEventCluster[]
  listAssessments: () => IntelligenceAssessment[]
  listSentimentAggregates: () => IntelligenceSentimentAggregate[]
  listMetricEvents: () => MetricIntelligenceEvent[]
  listImpacts: () => IntelligenceImpact[]
  listRevisions: () => ReturnType<CapabilityIntelligencePipeline['listRevisions']>
  listRawRecordSummaries: () => ReturnType<CapabilityIntelligencePipeline['listRawRecordSummaries']>
  purgeDerivedForRawRecords: CapabilityIntelligencePipeline['purgeDerivedForRawRecords']
  listRuntimeStates: () => RuntimeStateRecord[]
  listRuntimeStatesAsOf: (asOf: string) => RuntimeStateRecord[]
  reportConnectivityProbe: (sourceId: string, input: { ok: boolean; message: string }) => void
}

const PRODUCT_ID = 'market-intelligence'

const judgement: IntelligencePipelineBindings['judgement'] = {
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
  createEmptySnapshot: createEmptyIntelligencePipelineSnapshot
}

const bindings: IntelligencePipelineBindings = {
  productId: PRODUCT_ID,
  judgement,
  resolveSourceDefinition: getIntelligenceSourceDefinition,
  getAdapter: getIntelligenceAdapter,
  catalogReader: productSourceCatalogReader,
  sourceItems: productSourceItemReader,
  queuedJobsForNewItems: ['market-intelligence.normalizeRawRecords']
}

export function createIntelligencePipeline(deps?: {
  profileStore?: SourceProfileStore
  rawRecordStore?: RawRecordStore
  fetchText?: (url: string, sourceId: string) => Promise<string>
  fetchMetricTarget?: (target: MetricFetchTarget, sourceId: string) => Promise<string>
  snapshot?: IntelligencePipelineSnapshot
  stateStorage?: IntelligencePipelineStateStorage
  runtimeStateSnapshot?: RuntimeStateRecord[]
  runtimeStateStorage?: IntelligenceRuntimeStateStorage
  runtimeStateHistorySnapshot?: RuntimeStateRecord[]
  runtimeStateHistoryStorage?: IntelligenceRuntimeStateHistoryStorage
  eventPublisher?: IntelligenceEventPublisher
  sourceIssueNotifier?: SourceIssueNotifier
  clearAlarmByIdentity?: (input: Readonly<{
    eventTypeId: string
    dedupeVars: Readonly<Record<string, string>>
  }>) => Promise<unknown>
  onMetricWindow?: (input: Readonly<{ sourceId: string; payloadBody: string; payloadMetaJson?: string }>) => void
  now?: () => string
  /** 测试覆写某个源的适配器（默认取能力注册表里的真实适配器）。 */
  getAdapter?: IntelligencePipelineBindings['getAdapter']
}): IntelligencePipeline {
  const { getAdapter, ...rest } = deps ?? {}
  return createPipelineBase({
    bindings: getAdapter === undefined ? bindings : { ...bindings, getAdapter },
    ...rest
  })
}

export type IntelligenceSourcesService = BaseSourcesService & Readonly<{
  /** 期权偏斜采集器的探针：`bootstrap` 在装配完采集运行时后绑定。 */
  setOptionSkewProbe(probe?: () => Promise<Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>>): void
}>

export type IntelligenceSourcesServiceDeps = Omit<
  BaseSourcesServiceDeps,
  'productId' | 'probeConnection' | 'credentialedProviderProbes' | 'syncSourceOwnedSchedules' | 'sourceConnectionProbes' | 'hasAdapter' | 'projectJobRegistration'
> & Readonly<{
  requestGovernanceQueue?: ReturnType<typeof createSourceRequestGovernanceQueue>
  /** Proxy-aware platform transport for credentialed-provider probes; defaults to the platform fetch. */
  platformFetch?: typeof fetch
}>

function productCredentialedProviderSources(): readonly CredentialedProviderProbeSource[] {
  return [
    {
      sourceId: macroMarketPolicy.sourceId,
      isValidCredentialShape: isSafeTwelveDataApiKey,
      probe: (apiKey, deps) => probeTwelveDataConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: realMarketApiConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeRealMarketApiKey,
      probe: (apiKey, deps) => probeRealMarketApiConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: fredRatesConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeFredRatesApiKey,
      probe: (apiKey, deps) => probeFredRatesConnection(apiKey, {
        ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
        maxBodyBytes: deps.maxBodyBytes
      })
    },
    {
      sourceId: cryptoEtfSourcePolicy.sourceId,
      isValidCredentialShape: (credentialDraft) => {
        const trimmed = credentialDraft.trim()
        return trimmed.length > 0 && trimmed.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(trimmed)
      },
      probe: (apiKey, deps) => probeCryptoEtfConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      requestGovernancePolicy: cryptoEtfSourcePolicy.requestGovernance
    }
  ]
}

export function probeIntelligenceSourceConnection(
  config: IntelligenceSourceConfig,
  deps?: SourceConnectionProbeDeps
): Promise<SourceConnectionTestResult> {
  return probeSourceConnection(
    config,
    {
      getAdapter: getIntelligenceAdapter,
      catalog: productSourceCatalogReader,
      isMacroSource: isMacroSourceId,
      resolveMacroProbeTarget
    },
    deps
  )
}

export function createIntelligenceSourcesService(deps: IntelligenceSourcesServiceDeps): IntelligenceSourcesService {
  const sourceConnectionProbes = new Map<string, () => Promise<Readonly<{ ok: boolean }>>>()
  if (deps.capitalConditions !== undefined) {
    const probe = deps.capitalConditions.probe
    sourceConnectionProbes.set('defillama-stablecoins', async () => ({ ok: (await probe())?.ok === true }))
  }
  const base = createSourcesServiceBase({
    ...deps,
    productId: PRODUCT_ID,
    probeConnection: (config, probeDeps?: SourceConnectionProbeDeps): Promise<SourceConnectionTestResult> =>
      probeIntelligenceSourceConnection(config, probeDeps),
    credentialedProviderProbes: createCredentialedProviderProbes({
      ...(deps.requestGovernanceQueue === undefined ? {} : { requestGovernanceQueue: deps.requestGovernanceQueue }),
      ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      providers: productCredentialedProviderSources()
    }),
    syncSourceOwnedSchedules: input => syncSourceOwnedJobSchedules(input),
    sourceConnectionProbes,
    hasAdapter: sourceId => Boolean(getIntelligenceAdapter(sourceId)),
    projectJobRegistration
  })
  return {
    ...base,
    setOptionSkewProbe(probe) {
      base.setSourceConnectionProbe('deribit-options', async () => {
        const outcome = probe === undefined ? undefined : await probe()
        return { ok: outcome?.state === 'available' }
      })
    }
  }
}
