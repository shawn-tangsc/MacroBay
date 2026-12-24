import type { JobRuntime } from '@platform/jobs'

import type { IntelligencePipeline } from '@capabilities/data-sources'
import { enqueueIntelligencePipelineJobs } from '@capabilities/data-sources'
import {
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB
} from './jobIds'
import type { IntelligencePipelineJobTitleOf } from '@capabilities/data-sources'

/**
 * intelligence 的 6 个判读作业 handler（§4.1.19；从 data-sources `registerIntelligenceJobs` 拆出）：
 * 正文补全（enrichNewsDocuments）、评分（scoreNewsSentiment）、变更评估（assessChangedItems）、
 * 情绪聚合/簇/范围重评（refreshSentimentAggregates / reevaluateClusters / reevaluateSentimentScopes）。
 *
 * 数据源/采集侧的 9 个 handler（采集、归一化、原始记录回捞、翻译、归档、回放、重建索引、
 * parquet、purge）仍归 data-sources，由那条线迁进 data-sources configure。
 */
/** 新闻线作业依赖（在 data-sources 的公共形状上多出 sweeper 与 freshOnly 过滤）。 */
export type IntelligenceNewsSentimentJobs = Readonly<{
  enrichItems: (input: { itemIds?: string[]; limit?: number; freshOnly?: boolean }) => Promise<Readonly<{
    processed: number; available: number; tooShort: number; failed: number; skipped: number
  }>>
  scoreItems: (input: { itemIds?: string[]; limit?: number; rebuild?: boolean; suppressArrivalNotices?: boolean }) => Promise<Readonly<{
    processed: number; model: number; rules: number; skipped: number; unjudged: number
  }>>
  sweepDispatches?: () => Promise<unknown>
}>

export type IntelligencePipelineJobsDeps = Readonly<{
  pipeline: Pick<IntelligencePipeline, 'assessChangedItems' | 'refreshSentimentAggregates'>
  getNewsSentiment: () => IntelligenceNewsSentimentJobs | undefined
  jobTitleOf?: IntelligencePipelineJobTitleOf
}>

function defaultJobTitleOf(handlerId: string): string {
  return `Intelligence ${handlerId.split('.').pop() ?? handlerId}`
}

export function registerIntelligencePipelineJobs(jobRuntime: JobRuntime, deps: IntelligencePipelineJobsDeps): void {
  const identity = { titleOf: deps.jobTitleOf ?? defaultJobTitleOf }
  const enqueueJobs = (
    runtime: Pick<JobRuntime, 'enqueueDefinition'>,
    jobIds: readonly string[],
    payload: Record<string, unknown>
  ) => enqueueIntelligencePipelineJobs(runtime, jobIds, payload, identity)

  jobRuntime.registerHandler(INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; rebuild?: boolean; limit?: number; firstCollection?: boolean }
    const newsSentiment = deps.getNewsSentiment()
    if (newsSentiment === undefined) {
      await context.log({ level: 'warn', message: 'News sentiment service unavailable.' })
      return
    }
    const result = await newsSentiment.enrichItems(input.rebuild ? {} : { itemIds: input.itemIds, limit: input.limit })
    await context.log({
      level: 'info',
      message: `Enriched ${result.processed} news item(s); ${result.available} available, ${result.tooShort} short, ${result.failed} failed.`
    })
    if (input.rebuild) {
      await enqueueJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], { rebuild: true })
    } else if (input.itemIds?.length) {
      await enqueueJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], {
        newItemIds: input.itemIds,
        ...(input.firstCollection ? { firstCollection: true } : {})
      })
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; rebuild?: boolean; limit?: number; firstCollection?: boolean }
    const newsSentiment = deps.getNewsSentiment()
    if (newsSentiment === undefined) {
      await context.log({ level: 'warn', message: 'News sentiment service unavailable.' })
      return
    }
    if (!input.rebuild) {
      const enriched = await newsSentiment.enrichItems({
        ...(input.itemIds === undefined ? {} : { itemIds: input.itemIds }),
        freshOnly: true
      })
      if (enriched.processed > 0) {
        await context.log({ level: 'info', message: `Pre-score body top-up: ${enriched.available} available, ${enriched.tooShort} short, ${enriched.failed} failed.` })
      }
    }
    const result = await newsSentiment.scoreItems({
      ...(input.rebuild ? { limit: 500 } : { itemIds: input.itemIds, limit: input.limit }),
      ...(input.rebuild ? { rebuild: true } : {}),
      ...(input.firstCollection ? { suppressArrivalNotices: true } : {})
    })
    await context.log({
      level: 'info',
      message: `Scored ${result.processed} news item(s); model ${result.model}, rules ${result.rules}, `
        + `unjudged ${result.unjudged}, skipped ${result.skipped}.`
    })
  })

  jobRuntime.registerHandler(INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB, async (_payload, context) => {
    const newsSentiment = deps.getNewsSentiment()
    if (newsSentiment?.sweepDispatches === undefined) {
      await context.log({ level: 'warn', message: 'News dispatch sweeper unavailable.' })
      return
    }
    const result = await newsSentiment.sweepDispatches()
    await context.log({ level: 'info', message: `News dispatch sweep: ${JSON.stringify(result ?? {})}` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[] }
    await deps.pipeline.assessChangedItems(input)
    await context.log({ level: 'info', message: 'Assessed changed intelligence items.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB, async (payload, context) => {
    const input = payload as { scopeKey?: string; horizon?: '15m' | '1h' | '4h' | '24h'; itemIds?: string[] }
    await deps.pipeline.refreshSentimentAggregates(input)
    await context.log({ level: 'info', message: 'Refreshed sentiment aggregates.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REEVALUATE_CLUSTERS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; clusterId?: string }
    await deps.pipeline.assessChangedItems({ itemIds: input.itemIds })
    await context.log({ level: 'info', message: `Re-evaluated cluster ${input.clusterId ?? 'scoped items'}.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB, async (payload, context) => {
    const input = payload as { scopeKey?: string; horizon?: '15m' | '1h' | '4h' | '24h' }
    await deps.pipeline.refreshSentimentAggregates({
      scopeKey: input.scopeKey ?? 'global',
      horizon: input.horizon ?? '1h'
    })
    await context.log({ level: 'info', message: 'Re-evaluated sentiment scopes.' })
  })
}
