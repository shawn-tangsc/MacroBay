import type { createRuntimeStateStore } from '@platform/jobs'

import type {
  IntelligencePipelineJudgementPort
} from '../contracts/intelligencePipelinePorts'
import type { IntelligencePipelineBindings } from './intelligencePipeline'
import type { RawRecordStore } from './rawRecordStore'
import type { SourceProfileStore } from './sourceProfileStore'
import { describeNormalizeQueue } from './normalizeQueueDiagnostics'
import { selectNormalizationBatch } from './normalizationBatchSelection'
import { parseRecordForNormalization } from './normalizeRecordParsing'
import { settleNormalizedRecord } from './normalizeRecordOutcome'
import { resolveAndValidateRuntimeConfig } from './sourceRuntimeConfig'
import {
  mergeNormalizeStreak,
  normalizeStreakUpdate
} from './sourceStaleness'
import {
  createNormalizeWriteIndex,
  processNormalizedDraft,
  type IntelligencePipelineState
} from './intelligencePipelineWrite'

type RuntimeStateStore = ReturnType<typeof createRuntimeStateStore>

export type NormalizeRawRecordsContext = {
  bindings: IntelligencePipelineBindings
  judgement: IntelligencePipelineJudgementPort
  state: IntelligencePipelineState
  rawRecordStore: RawRecordStore
  profileStore: SourceProfileStore
  runtimeStateStore: RuntimeStateStore
  onMetricWindow?: (input: Readonly<{ sourceId: string; payloadBody: string; payloadMetaJson?: string }>) => void
  persistState: () => Promise<void>
  publishNewItems: (newItemIds: string[]) => Promise<void>
}

export async function normalizeRawRecordsBatch(
  ctx: NormalizeRawRecordsContext,
  input: Readonly<{ sourceId?: string; limit?: number }>
): Promise<{
  processedCount: number
  failedCount: number
  staleNewsCount: number
  staleReceivedCount: number
  queuedJobs: string[]
  newItemIds: string[]
  backfillItemIds: string[]
}> {
  const { bindings, judgement, state, rawRecordStore, profileStore, runtimeStateStore } = ctx
  const sourceId = input.sourceId
  const limit = input.limit ?? 100
  const queuedJobs: string[] = []
  let processedCount = 0
  let failedCount = 0
  let stateDirty = false
  // 按源记「解析失败 / 解析成功」：`normalize-failing` 判据读的是同源连续失败，不是全局失败数。
  const normalizeStats = new Map<string, { failed: number; parsed: number }>()
  const newItemIds: string[] = []
  const backfillItemIds: string[] = []
  // 一批归一化共用：items/revisions/metricEvents 的写索引与聚类索引只建一次。
  const writeIndex = createNormalizeWriteIndex(state)
  const clusterResolver = judgement.createClusterResolverIndex({
    existingClusters: [...state.clusters.values()],
    existingItems: [...state.items.values()]
  })
  const pending = selectNormalizationBatch(rawRecordStore, {
    ...(sourceId === undefined ? {} : { sourceId }),
    limit,
    newsSourceIds: judgement.newsSentimentSourceIds
  })

  for (const rawRecord of pending) {
    const definition = bindings.resolveSourceDefinition(rawRecord.sourceId)
    const adapter = bindings.getAdapter(rawRecord.sourceId)
    if (!definition || !adapter) continue

    const profile = await profileStore.resolveProfile(rawRecord.sourceId)
    const { config } = resolveAndValidateRuntimeConfig({ definition, profile }, bindings.sourceItems)

    const stats = normalizeStats.get(rawRecord.sourceId) ?? { failed: 0, parsed: 0 }
    normalizeStats.set(rawRecord.sourceId, stats)

    const recordParse = parseRecordForNormalization({
      rawRecord,
      adapter,
      config,
      readPayloadBody: (record) => rawRecordStore.readPayloadBody(record),
      ...(ctx.onMetricWindow ? { onMetricWindow: ctx.onMetricWindow } : {})
    })
    // 失败的记录转 `failed` 离开待办：只隔离不挪队头，下一轮捞回来的还是这 100 条（2026-11-21）。
    if (recordParse.state === 'failed') {
      failedCount += 1
      stats.failed += 1
      rawRecordStore.markFailed(rawRecord.rawRecordId, recordParse.marker)
      continue
    }
    const { parsed } = recordParse
    stats.parsed += 1
    rawRecordStore.markParsed(rawRecord.rawRecordId)

    const drafts = adapter.normalizeParsedItems
      ? adapter.normalizeParsedItems({
          config,
          parsed,
          rawRecordId: rawRecord.rawRecordId,
          detectedAt: rawRecord.detectedAt
        })
      : [
          adapter.normalizeParsedItem({
            config,
            parsed,
            rawRecordId: rawRecord.rawRecordId,
            detectedAt: rawRecord.detectedAt
          })
        ]

    let recordProcessed = false
    let recordIgnored = false
    let ignoredAudit: ReturnType<IntelligencePipelineJudgementPort['classifyParsedIntelligence']> | undefined
    for (const draft of drafts) {
      const classification = judgement.classifyParsedIntelligence({
        sourceId: rawRecord.sourceId,
        draft,
        parsed
      })

      if (classification.outcome === 'ignore') {
        recordIgnored = true
        ignoredAudit = classification
        continue
      }

      const enrichedDraft = judgement.enrichDraftWithClassification(draft, classification)
      // One decision, two consumers: the label and the queue status must agree, so compute it
      // once here and hand the same boolean into the draft writer.
      const isBackfill = judgement.resolveIsBackfillLabel({
        publishedAt: enrichedDraft.publishedAt,
        detectedAt: enrichedDraft.detectedAt,
        intelligenceLayer: enrichedDraft.intelligenceLayer ?? definition.intelligenceLayer,
        eventFamily: enrichedDraft.eventFamily ?? definition.eventFamily
      })
      const itemCountBefore = newItemIds.length
      const created = processNormalizedDraft({
        judgement,
        draft: enrichedDraft,
        parsed,
        rawRecord,
        config,
        adapterParserVersion: adapter.parserVersion,
        definition,
        classification,
        items: state.items,
        clusters: state.clusters,
        revisions: state.revisions,
        metricEvents: state.metricEvents,
        writeIndex,
        clusterResolver,
        newItemIds,
        isBackfill
      })
      if (created) {
        recordProcessed = true
        stateDirty = true
        if (isBackfill && newItemIds.length > itemCountBefore) {
          backfillItemIds.push(newItemIds[newItemIds.length - 1]!)
        }
      }
    }

    const settled = settleNormalizedRecord({
      rawRecord,
      store: rawRecordStore,
      recordProcessed,
      ...(recordIgnored && ignoredAudit !== undefined ? { ignoredAudit } : {}),
      newsSourceIds: judgement.newsSentimentSourceIds,
      classifierVersion: judgement.sourceClassifierVersion,
      enqueue: (jobId) => queueJob(queuedJobs, jobId)
    })
    if (settled === 'processed') processedCount += 1
  }

  if (stateDirty) {
    await ctx.persistState()
    await ctx.publishNewItems([...newItemIds])
  }
  // 同源连续失败要跨轮存活：只在这一轮归一化过的源上合并，别碰没轮到的源。
  const nowIso = new Date().toISOString()
  for (const [statSourceId, stats] of normalizeStats) {
    const existing = runtimeStateStore.get('product', bindings.productId, statSourceId)
    if (!existing) continue
    const checkpoint = existing.checkpoint as Record<string, unknown> | undefined
    runtimeStateStore.upsert({
      owner: 'product',
      productId: bindings.productId,
      resourceId: statSourceId,
      checkpoint: mergeNormalizeStreak(
        checkpoint,
        normalizeStreakUpdate({ checkpoint, failed: stats.failed, processed: stats.parsed, nowIso })
      )
    })
  }

  // 饿死诊断：新原始记录进来、却超过一天没有归一化出来的新闻条目——这次就是它被静默盖住的。
  // 第二个数字不分来源，盯的是「队列整体还在不在动」：那次连 730 条行情记录也一起卡住了。
  const queueDiagnostics = describeNormalizeQueue(rawRecordStore.listUnprocessed(), {
    newsSourceIds: judgement.newsSentimentSourceIds
  })
  return { processedCount, failedCount, ...queueDiagnostics, queuedJobs: [...queuedJobs], newItemIds, backfillItemIds }
}

function queueJob(jobs: string[], jobId: string): void {
  if (!jobs.includes(jobId)) jobs.push(jobId)
}
