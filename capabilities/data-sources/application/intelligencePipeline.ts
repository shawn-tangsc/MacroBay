import { createRuntimeStateStore } from '@platform/jobs'
import type { RuntimeStateRecord } from '@platform/jobs'

import {
  appendRuntimeStateRevision,
  resolveRuntimeStatesAsOf,
  seedRuntimeStateRevisions
} from '@platform/ai/analysis-run/store/runtimeStateHistory'

import type { MetricFetchTarget } from '../adapters/resolveMetricFetchTargets'
import { DATA_SOURCES_NOTIFICATION_EVENT_IDS } from '../contracts/notificationEventIds'
import type {
  IntelligencePipelineAdapterLookup,
  IntelligencePipelineJudgementPort,
  PipelineAssessment,
  PipelineEventCluster,
  PipelineEventPublisher,
  PipelineImpact,
  PipelineItem,
  PipelineMetricEvent,
  PipelineSentimentAggregate,
  PipelineSentimentHorizon,
  PipelineSentimentSignal,
  PipelineSnapshot,
  PipelineStateStorage
} from '../contracts/intelligencePipelinePorts'
import type { IntelligenceItemRevision, SafeRawRecordSummary } from '../schema/intelligenceRecord'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import type { IntelligenceRuntimeStateHistoryStorage } from '../store/intelligenceRuntimeStateHistoryStorage'
import type { IntelligenceRuntimeStateStorage } from '../store/intelligenceRuntimeStateStorage'
import { buildFixtureRawRecords } from './intelligencePipelineFixtureRecords'
import { rawRecordCollectionCallbacks } from './rawRecordCollectionCallbacks'
import {
  splitRetiredPipelineOutput, purgeDerivedForRawRecordsState,
  type IntelligencePipelineState
} from './intelligencePipelineWrite'
import {
  assessChangedItemsState,
  refreshSentimentAggregatesState,
  retryItemAssessmentState
} from './intelligencePipelineAssessment'
import { buildPipelineHealthSnapshot } from './pipelineHealth'
import { createRawRecordStore, type RawRecordStore } from './rawRecordStore'
import { isDefillamaStablecoinRetiredPath } from './sourceRetirementPolicy'
import { createInMemoryProfileStorage, createSourceProfileStore, type SourceProfileStore } from './sourceProfileStore'
import type { SourceCatalogReader, SourceItemReader } from './sourceRegistryPorts'
import { collectSourceOnce, type SourceCollectionResult } from './sourceCollectionRun'
import { notifySourceIssueForSource, type SourceIssueNotifier } from './sourceIssueNotifier'
import {
  lastPublishedAtAdvanced,
  preserveLastPublishedAt,
  preserveNormalizeStreak
} from './sourceStaleness'
import { normalizeRawRecordsBatch } from './intelligencePipelineNormalize'
import { dispatchMetricWindowSink } from './metricWindowSinkRegistry'
import type { IntelligencePipelineHealth } from './pipelineHealth'

export type { IntelligencePipelineHealth } from './pipelineHealth'
export { EMPTY_SOURCE_COLLECTION_COUNTS } from './sourceCollectionRun'
export type { SourceCollectionCounts, SourceCollectionResult } from './sourceCollectionRun'

const SOURCE_STALE_EVENT_ID = DATA_SOURCES_NOTIFICATION_EVENT_IDS.sourceStale
const SOURCE_FAILED_EVENT_ID = DATA_SOURCES_NOTIFICATION_EVENT_IDS.sourceConsecutiveFailed

export type IntelligencePipeline = {
  collectSource: (input: { sourceId: string; runId: string; fixtureText?: string }) => Promise<SourceCollectionResult>
  normalizeRawRecords: (input: { sourceId?: string; limit?: number }) => Promise<{
    processedCount: number
    /** 解析失败但**没有挡住队列**的记录数（一条坏记录继续留在待办里，下一轮重试）。 */
    failedCount: number
    /** 超过 24 小时还没归一化出来的新闻原始记录数（饿死诊断，见 `registerIntelligenceJobs`）。 */
    staleNewsCount: number
    /** 超过 24 小时还停在「已接收」的原始记录数，不分来源：盯的是队列整体还在不在动。 */
    staleReceivedCount: number
    queuedJobs: string[]
    newItemIds: string[]
    /** Items older than the backfill age: created, but kept out of the translate/assess queues. */
    backfillItemIds: string[]
  }>
  assessChangedItems: (input: { itemIds?: string[] }) => Promise<{ assessmentCount: number; failedCount: number }>
  retryItemAssessment: (input: { itemId: string }) => Promise<{ assessmentCount: number; failedCount: number }>
  refreshSentimentAggregates: (input: {
    scopeKey?: string
    horizon?: PipelineSentimentHorizon
    itemIds?: string[]
  }) => Promise<{ aggregateCount: number }>
  getHealth: (sourceId: string) => IntelligencePipelineHealth | undefined
  listItems: () => PipelineItem[]
  listClusters: () => PipelineEventCluster[]
  listAssessments: () => PipelineAssessment[]
  listSentimentAggregates: () => PipelineSentimentAggregate[]
  listMetricEvents: () => PipelineMetricEvent[]
  listImpacts: () => PipelineImpact[]
  listRevisions: () => IntelligenceItemRevision[]
  listRawRecordSummaries: () => SafeRawRecordSummary[]
  purgeDerivedForRawRecords: (rawRecordIds: readonly string[]) => Promise<{ removedItemIds: readonly string[]; removedRevisions: number; removedAssessments: number; removedImpacts: number; removedSignals: number }>
  listRuntimeStates: () => RuntimeStateRecord[]
  listRuntimeStatesAsOf: (asOf: string) => RuntimeStateRecord[]
  reportConnectivityProbe: (sourceId: string, input: { ok: boolean; message: string }) => void
}

/** 产品/装配注入的绑定：源读口、适配器、下游作业与判读端口（能力包不写产品 id 字面量）。 */
export type IntelligencePipelineBindings = {
  productId: string
  judgement: IntelligencePipelineJudgementPort
  resolveSourceDefinition: (sourceId: string) => IntelligenceSourceDefinition | undefined
  getAdapter: IntelligencePipelineAdapterLookup
  catalogReader: SourceCatalogReader
  sourceItems: SourceItemReader
  /** 新条目落盘后要排的下游作业 id（产品壳声明）。 */
  queuedJobsForNewItems: readonly string[]
}

export type IntelligencePipelineDeps = {
  bindings: IntelligencePipelineBindings
  profileStore?: SourceProfileStore
  rawRecordStore?: RawRecordStore
  fetchText?: (url: string, sourceId: string) => Promise<string>
  fetchMetricTarget?: (target: MetricFetchTarget, sourceId: string) => Promise<string>
  snapshot?: PipelineSnapshot
  stateStorage?: PipelineStateStorage
  runtimeStateSnapshot?: RuntimeStateRecord[]
  runtimeStateStorage?: IntelligenceRuntimeStateStorage
  runtimeStateHistorySnapshot?: RuntimeStateRecord[]
  runtimeStateHistoryStorage?: IntelligenceRuntimeStateHistoryStorage
  eventPublisher?: PipelineEventPublisher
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
}

export function createIntelligencePipeline(deps: IntelligencePipelineDeps): IntelligencePipeline {
  const { bindings } = deps
  const { productId, judgement } = bindings
  const profileStore = deps.profileStore ?? createSourceProfileStore(
    createInMemoryProfileStorage(),
    bindings.catalogReader,
    bindings.sourceItems
  )
  const rawRecordStore = deps.rawRecordStore ?? createRawRecordStore(deps.now === undefined ? undefined : { now: deps.now })
  const fetchText = deps.fetchText
  const fetchMetricTarget = deps.fetchMetricTarget
  const runtimeStateStore = createRuntimeStateStore()
  const retiredRuntimeStateSnapshot = (deps.runtimeStateSnapshot ?? []).filter(
    (record) => isDefillamaStablecoinRetiredPath(record.resourceId)
  )
  const runtimeStateSnapshot = (deps.runtimeStateSnapshot ?? []).filter(
    (record) => !isDefillamaStablecoinRetiredPath(record.resourceId)
  )
  const retiredRuntimeStateHistorySnapshot = (deps.runtimeStateHistorySnapshot ?? []).filter(
    (record) => isDefillamaStablecoinRetiredPath(record.resourceId)
  )
  const runtimeStateHistorySnapshot = (deps.runtimeStateHistorySnapshot ?? []).filter(
    (record) => !isDefillamaStablecoinRetiredPath(record.resourceId)
  )
  for (const record of runtimeStateSnapshot) {
    runtimeStateStore.upsert({
      owner: record.owner,
      productId: record.productId,
      resourceId: record.resourceId,
      status: record.status,
      checkpoint: record.checkpoint,
      cursorPreview: record.cursorPreview,
      lastSuccessAt: record.lastSuccessAt,
      lastFailureAt: record.lastFailureAt
    })
  }
  let runtimeStateRevisions = seedRuntimeStateRevisions(
    runtimeStateHistorySnapshot,
    runtimeStateSnapshot
  )
  const initialSnapshot = deps.snapshot ?? judgement.createEmptySnapshot()
  const retiredOutput = splitRetiredPipelineOutput(initialSnapshot)

  const state: IntelligencePipelineState = {
    items: new Map(retiredOutput.active.items.map((item) => [item.itemId, item])),
    clusters: new Map(retiredOutput.active.clusters.map((cluster) => [cluster.clusterId, cluster])),
    revisions: [...retiredOutput.active.revisions],
    assessments: [...retiredOutput.active.assessments],
    sentimentSignals: [...retiredOutput.active.sentimentSignals],
    sentimentAggregates: new Map(
      retiredOutput.active.sentimentAggregates.map((aggregate) => [aggregate.aggregateId, aggregate])
    ),
    metricEvents: [...retiredOutput.active.metricEvents],
    impacts: [...retiredOutput.active.impacts]
  }
  const {
    items,
    clusters,
    revisions,
    assessments,
    sentimentSignals,
    sentimentAggregates,
    metricEvents,
    impacts
  } = state
  const previousHealthStatus = new Map<string, IntelligencePipelineHealth['runtimeStatus']>()

  async function publishEventsAfterPersist(input: {
    newItemIds?: string[]
    impacts?: Array<{ impact: PipelineImpact; item: PipelineItem }>
    aggregates?: Array<{ aggregate: PipelineSentimentAggregate; previous?: PipelineSentimentAggregate }>
    sourceIds?: string[]
  }): Promise<void> {
    const publisher = deps.eventPublisher
    if (!publisher) return

    for (const itemId of input.newItemIds ?? []) {
      const item = items.get(itemId)
      if (item) {
        await publisher.publishItemCreated(item)
        if (item.clusterId) {
          const cluster = clusters.get(item.clusterId)
          if (cluster) await publisher.publishClusterUpdated(cluster)
        }
      }
    }

    for (const entry of input.impacts ?? []) {
      await publisher.publishImpactCreated({
        impact: entry.impact,
        item: entry.item,
        title: entry.item.title,
        summary: entry.item.summary
      })
    }

    for (const entry of input.aggregates ?? []) {
      await publisher.publishSentimentUpdated(entry)
    }

    for (const sourceId of input.sourceIds ?? []) {
      const health = buildHealthSnapshot(sourceId)
      if (!health) continue
      const previousStatus = previousHealthStatus.get(sourceId)
      if (previousStatus === health.runtimeStatus) continue
      await publisher.publishSourceHealthChanged({ health, previousStatus })
      previousHealthStatus.set(sourceId, health.runtimeStatus)
    }
  }

  function buildHealthSnapshot(sourceId: string): IntelligencePipelineHealth | undefined {
    return buildPipelineHealthSnapshot({
      sourceId,
      productId,
      runtimeStateStore,
      definition: bindings.resolveSourceDefinition(sourceId),
      isRetired: isDefillamaStablecoinRetiredPath
    })
  }

  function persistState(): Promise<void> {
    if (!deps.stateStorage) return Promise.resolve()
    return deps.stateStorage.write({
      items: [...retiredOutput.legacy.items, ...items.values()],
      clusters: [...retiredOutput.legacy.clusters, ...clusters.values()],
      revisions: [...retiredOutput.legacy.revisions, ...revisions],
      assessments: [...retiredOutput.legacy.assessments, ...assessments],
      sentimentSignals: [...retiredOutput.legacy.sentimentSignals, ...sentimentSignals],
      sentimentAggregates: [...retiredOutput.legacy.sentimentAggregates, ...sentimentAggregates.values()],
      metricEvents: [...retiredOutput.legacy.metricEvents, ...metricEvents],
      impacts: [...retiredOutput.legacy.impacts, ...impacts],
      updatedAt: new Date().toISOString()
    })
  }

  async function persistRuntimeHealth(): Promise<void> {
    if (deps.runtimeStateStorage) {
      await deps.runtimeStateStorage.writeAll([...retiredRuntimeStateSnapshot, ...runtimeStateStore.list()])
    }
    if (deps.runtimeStateHistoryStorage) {
      await deps.runtimeStateHistoryStorage.writeAll([...retiredRuntimeStateHistorySnapshot, ...runtimeStateRevisions])
    }
  }

  async function recordRuntimeHealthRevision(sourceId: string): Promise<void> {
    const next = runtimeStateStore.get('product', productId, sourceId)
    if (!next) return
    runtimeStateRevisions = appendRuntimeStateRevision(runtimeStateRevisions, next)
    await persistRuntimeHealth()
  }

  async function recordCollectionFailure(sourceId: string, message: string): Promise<void> {
    runtimeStateStore.recordFailure('product', productId, sourceId, message)
    await recordRuntimeHealthRevision(sourceId)
    await publishEventsAfterPersist({ sourceIds: [sourceId] })
    await notifySourceIssueForSource({
      notifier: deps.sourceIssueNotifier,
      sourceId,
      health: buildHealthSnapshot(sourceId),
      adapterConfig: bindings.resolveSourceDefinition(sourceId)?.adapterConfig
    })
  }

  /**
   * 部分失败（有产出、也有失败单元）：检查点与真实产出照常保留，但源健康标记 failed、
   * 连续失败继续计数、失败摘要进健康快照，不让「账号长期 404」被一次成功轮盖掉。
   */
  async function recordCollectionPartialFailure(
    sourceId: string,
    checkpoint: Record<string, unknown> | undefined,
    _summary: string,
    message: string
  ): Promise<void> {
    const previousCheckpoint = runtimeStateStore.get('product', productId, sourceId)
      ?.checkpoint as Record<string, unknown> | undefined
    const nextCheckpoint = preserveLastPublishedAt(
      preserveNormalizeStreak(checkpoint, previousCheckpoint),
      previousCheckpoint
    )
    runtimeStateStore.recordFailure('product', productId, sourceId, message)
    runtimeStateStore.upsert({
      owner: 'product',
      productId,
      resourceId: sourceId,
      status: 'failed',
      checkpoint: nextCheckpoint,
      cursorPreview: message,
      lastSuccessAt: new Date().toISOString()
    })
    await recordRuntimeHealthRevision(sourceId)
    await publishEventsAfterPersist({ sourceIds: [sourceId] })
    await notifySourceIssueForSource({
      notifier: deps.sourceIssueNotifier,
      sourceId,
      health: buildHealthSnapshot(sourceId),
      adapterConfig: bindings.resolveSourceDefinition(sourceId)?.adapterConfig
    })
  }

  async function recordCollectionSuccess(
    sourceId: string,
    checkpoint?: Record<string, unknown>,
    summary?: string
  ): Promise<void> {
    // 采集成功会整份换掉 checkpoint；归一化连续失败是另一条线的状态，不能因此被清零。
    const previousCheckpoint = runtimeStateStore.get('product', productId, sourceId)
      ?.checkpoint as Record<string, unknown> | undefined
    // `lastPublishedAt` 还要再护一层：这一轮没带来新条目时它不该被换成空值或更旧的值，
    // 否则「停更」判据会退回 lastSuccessAt（2026-11-07 CoinDesk 的假绿就是这个形状）。
    const nextCheckpoint = preserveLastPublishedAt(
      preserveNormalizeStreak(checkpoint, previousCheckpoint),
      previousCheckpoint
    )
    runtimeStateStore.recordSuccess('product', productId, sourceId, nextCheckpoint, summary)
    await recordRuntimeHealthRevision(sourceId)
    await publishEventsAfterPersist({ sourceIds: [sourceId] })
    /**
     * 两条报警各自的恢复点（都不新建记录、不推送）：
     * - **连续失败**：采集成功即不再成立（>3 的连败被这一次成功打断），每次成功都清一次；
     * - **停更**：只有检查点里的 `lastPublishedAt` 真的前进了才算——采集成功、请求 200、
     *   去重挡掉的旧条目都不算，那些情况下读者看到的还是几天前的新闻。
     */
    if (deps.clearAlarmByIdentity !== undefined) {
      await deps.clearAlarmByIdentity({ eventTypeId: SOURCE_FAILED_EVENT_ID, dedupeVars: { sourceId } })
      if (lastPublishedAtAdvanced(previousCheckpoint, nextCheckpoint)) {
        await deps.clearAlarmByIdentity({ eventTypeId: SOURCE_STALE_EVENT_ID, dedupeVars: { sourceId } })
      }
    }
    await notifySourceIssueForSource({
      notifier: deps.sourceIssueNotifier,
      sourceId,
      health: buildHealthSnapshot(sourceId),
      adapterConfig: bindings.resolveSourceDefinition(sourceId)?.adapterConfig
    })
  }

  return {
    async collectSource({ sourceId, runId, fixtureText }) {
      // 数字与去重逻辑在 `sourceCollectionRun.ts`（本文件只做接线：这一层不该再长）。
      return collectSourceOnce(
        {
          resolveDefinition: bindings.resolveSourceDefinition,
          getAdapter: bindings.getAdapter,
          sourceItems: bindings.sourceItems,
          queuedJobsForNewItems: bindings.queuedJobsForNewItems,
          resolveProfile: (id) => profileStore.resolveProfile(id),
          ...rawRecordCollectionCallbacks(rawRecordStore),
          recordSuccess: recordCollectionSuccess,
          recordFailure: recordCollectionFailure,
          recordPartialFailure: recordCollectionPartialFailure,
          fetchText,
          fetchMetricTarget,
          fixtureRecords: buildFixtureRawRecords
        },
        { sourceId, runId, ...(fixtureText === undefined ? {} : { fixtureText }) }
      )
    },

    async normalizeRawRecords({ sourceId, limit = 100 }) {
      return normalizeRawRecordsBatch(
        {
          bindings,
          judgement,
          state,
          rawRecordStore,
          profileStore,
          runtimeStateStore,
          onMetricWindow: deps.onMetricWindow ?? dispatchMetricWindowSink,
          persistState,
          publishNewItems: (newItemIds) => publishEventsAfterPersist({ newItemIds })
        },
        { ...(sourceId === undefined ? {} : { sourceId }), limit }
      )
    },

    async assessChangedItems({ itemIds }) {
      const outcome = assessChangedItemsState({
        state,
        judgement,
        definitionOf: bindings.resolveSourceDefinition,
        ...(itemIds === undefined ? {} : { itemIds })
      })
      if (outcome.assessmentCount > 0 || outcome.failedCount > 0) {
        await persistState()
        await publishEventsAfterPersist({ impacts: outcome.publishedImpacts })
      }
      return { assessmentCount: outcome.assessmentCount, failedCount: outcome.failedCount }
    },

    async retryItemAssessment({ itemId }) {
      const outcome = retryItemAssessmentState({
        state,
        judgement,
        itemId,
        definitionOf: bindings.resolveSourceDefinition
      })
      if (outcome === undefined) return { assessmentCount: 0, failedCount: 0 }
      if (outcome.assessmentCount > 0 || outcome.failedCount > 0) {
        await persistState()
        await publishEventsAfterPersist({ impacts: outcome.publishedImpacts })
      }
      return { assessmentCount: outcome.assessmentCount, failedCount: outcome.failedCount }
    },

    async refreshSentimentAggregates({ scopeKey, horizon = '1h', itemIds }) {
      const outcome = refreshSentimentAggregatesState({
        state,
        judgement,
        ...(scopeKey === undefined ? {} : { scopeKey }),
        horizon,
        ...(itemIds === undefined ? {} : { itemIds })
      })
      await persistState()
      await publishEventsAfterPersist({ aggregates: outcome.changedAggregates })
      return { aggregateCount: outcome.aggregateCount }
    },

    getHealth(sourceId) {
      return buildHealthSnapshot(sourceId)
    },

    listItems: () => [...items.values()],
    listClusters: () => [...clusters.values()],
    listAssessments: () => [...assessments],
    listSentimentAggregates: () => [...sentimentAggregates.values()],
    listMetricEvents: () => [...metricEvents],
    listImpacts: () => [...impacts],
    listRevisions: () => [...revisions],
    listRawRecordSummaries: () => rawRecordStore.listSafeSummaries(),
    purgeDerivedForRawRecords: (rawRecordIds) => purgeDerivedForRawRecordsState(state, rawRecordIds, persistState),
    listRuntimeStates: () =>
      runtimeStateStore
        .list()
        .filter((entry) => !isDefillamaStablecoinRetiredPath(entry.resourceId)),
    listRuntimeStatesAsOf: (asOf) =>
      resolveRuntimeStatesAsOf(runtimeStateRevisions, asOf).filter(
        (entry) => !isDefillamaStablecoinRetiredPath(entry.resourceId)
      ),

    reportConnectivityProbe(sourceId, { ok, message }) {
      if (isDefillamaStablecoinRetiredPath(sourceId)) return
      if (ok) {
        void recordCollectionSuccess(sourceId, undefined, message)
        return
      }
      void recordCollectionFailure(sourceId, message)
    }
  }
}
