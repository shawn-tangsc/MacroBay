/**
 * 情报流水线作业的入队机制：同一份 payload，按各个作业的语义裁成对应形状后入队。
 *
 * 作业归属读能力 id（data-sources），作业标题由装配方注入。作业 id 全部来自
 * 本包 `contracts/jobIds`（迁移期沿用旧字符串，零变化）。
 */
import type { JobRuntime } from '@platform/jobs'

import {
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB,
  translationJobDefinitionId,
  capabilityIdOfPipelineJob
} from '../contracts/jobIds'

export type IntelligencePipelineEnqueueIdentity = Readonly<{
  /** 每个 handler 的作业标题（文案归装配方，能力层不写死）。 */
  titleOf: (handlerId: string) => string
}>

export async function enqueueIntelligencePipelineJobs(
  // 只用到 `enqueueDefinition`：收窄到这一项，定时回捞这类只拿得到注册能力的调用方也能用，
  // 不必为了一个入队点伪造一整个运行时。
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition'>,
  jobIds: readonly string[],
  payload: Record<string, unknown>,
  identity: IntelligencePipelineEnqueueIdentity
): Promise<void> {
  // A 365-day backfill must not spend one model call per day: those items are stored, marked
  // `pending`, and stay out of the translate/assess queues (the reader can still translate one by hand).
  const backfill = new Set(
    Array.isArray(payload.backfillItemIds)
      ? payload.backfillItemIds.filter((entry): entry is string => typeof entry === 'string')
      : []
  )
  const queuedItemIds = Array.isArray(payload.newItemIds)
    ? payload.newItemIds.filter((entry): entry is string => typeof entry === 'string' && !backfill.has(entry))
    : undefined

  for (const handlerId of jobIds) {
    let jobPayload: Record<string, unknown> = payload
    // Translation is the one job whose definition identity names its source: the run log groups
    // history by it, so it may not carry a timestamp or a random tail.
    let definitionId = `${handlerId}:${String(payload.sourceId ?? 'global')}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`
    if (handlerId === INTELLIGENCE_TRANSLATE_ITEMS_JOB && queuedItemIds) {
      if (queuedItemIds.length === 0) continue
      const sourceId = typeof payload.sourceId === 'string' && payload.sourceId ? payload.sourceId : undefined
      // Dropping `sourceId` here is what made each batch invisible under the run log's source
      // filter: the projection reads it off the payload, and an empty source set matches nothing.
      jobPayload = { itemIds: queuedItemIds, reason: 'new-item', ...(sourceId ? { sourceId } : {}) }
      definitionId = translationJobDefinitionId(sourceId)
    } else if (
      (handlerId === INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB ||
        handlerId === INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB ||
        handlerId === INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB ||
        handlerId === INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB) &&
      Array.isArray(payload.newItemIds)
    ) {
      const assessLike =
        handlerId === INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB ||
        handlerId === INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB
      if (assessLike && queuedItemIds?.length === 0) continue
      jobPayload = { ...payload, itemIds: assessLike ? queuedItemIds : payload.newItemIds }
    }
    await jobRuntime.enqueueDefinition({
      id: definitionId,
      owner: 'capability',
      capabilityId: capabilityIdOfPipelineJob(handlerId),
      handlerId,
      title: identity.titleOf(handlerId),
      trigger: { kind: 'manual' },
      payload: jobPayload
    })
  }
}
