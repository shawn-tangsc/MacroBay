/**
 * 产品侧薄绑定：情报写管线机制已迁入 `capabilities/data-sources/application/intelligencePipeline.ts`。
 *
 * 这里只保留原导出签名与类型，并把产品注入口绑给能力包：产品 id、源定义/适配器/读口、
 * 新条目下游作业 id，以及判读端口（来自 `@capabilities/intelligence` 的公开入口）。
 */
import type { RuntimeStateRecord } from '@platform/jobs'
import type {
  IntelligenceItemRevision,
  SafeRawRecordSummary,
  MetricFetchTarget,
  IntelligenceRuntimeStateStorage,
  IntelligenceRuntimeStateHistoryStorage,
  IntelligencePipelineHealth,
  RawRecordStore,
  SourceProfileStore,
  SourceIssueNotifier,
  SourceCollectionResult
} from '@capabilities/data-sources'
import {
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
  createIntelligencePipeline as createBase,
  type IntelligencePipelineBindings,
  type IntelligencePipeline as CapabilityIntelligencePipeline
} from '@capabilities/data-sources'
import { getIntelligenceAdapter } from '../service/intelligence/adapters/adapterRegistry'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'
import { productSourceCatalogReader, productSourceItemReader } from '../service/intelligence/application/sourceRegistryPorts'

export type { IntelligencePipelineHealth } from '@capabilities/data-sources'
export type { SourceCollectionCounts, SourceCollectionResult } from '@capabilities/data-sources'
export { EMPTY_SOURCE_COLLECTION_COUNTS } from '@capabilities/data-sources'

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
  listRevisions: () => IntelligenceItemRevision[]
  listRawRecordSummaries: () => SafeRawRecordSummary[]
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
  /** 来源事件提交（`source.consecutive-failed` / `source.stale`）；不注入就不发通知。 */
  sourceIssueNotifier?: SourceIssueNotifier
  /**
   * 报警清位（平台 `clearAlarmByIdentity`）。**只在「真的带来新条目」时**调：
   * 采集成功不算、请求 200 不算——本轮 `lastPublishedAt` 没有前进就不清。
   * 不注入时采集链路照常，只是停更报警不会被清（用例与样例模式）。
   */
  clearAlarmByIdentity?: (input: Readonly<{
    eventTypeId: string
    dedupeVars: Readonly<Record<string, string>>
  }>) => Promise<unknown>
  /**
   * 一个 metric 载荷刚解析完时，把**采集存下的整窗字节**交给产品自己的历史表。
   *
   * feed item 只需要最新一条，而国债四档的走势需要整年：这里传原文（与解析器看到的是同一份
   * 字节），不传被压成「最新一条」的形状。写历史失败不允许打断采集——item、健康与通知是这一轮
   * 的正事，历史是第二份副本。
   */
  onMetricWindow?: (input: Readonly<{ sourceId: string; payloadBody: string; payloadMetaJson?: string }>) => void
  /**
   * 采集时刻。**只给用例注入**：它同时是原始记录的 `detectedAt`，而 `isBackfillItem` 拿它跟发布日期
   * 比 `BACKFILL_AGE_MS` 判回填——一边写死发布日期、一边读墙钟，用例就会随日历腐坏。
   */
  now?: () => string
}): IntelligencePipeline {
  const pipeline: CapabilityIntelligencePipeline = createBase({
    bindings,
    ...deps
  })
  return pipeline
}
