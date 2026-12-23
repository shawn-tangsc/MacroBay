/**
 * 采集/情报流水线作业的 handler 公开入口（能力侧本体，§4.1.19）。
 *
 * 数据源/采集侧 9 个 handler（采集、归一化、原始记录回捞、翻译、归档、parquet、purge、
 * replay、reindex）在这里登记；intelligence 的 6 个判读作业已迁回
 * `capabilities/intelligence/jobs/registerIntelligencePipelineJobs.ts`。
 * 作业归属的产品 id、标题、采集流水角色名与跨能力端口由装配方经 `deps` 注入——能力层不写死产品 id，也不 import 其它能力包（G11）。
 * 作业调度只走 `@platform/jobs`：采集按源开关排期、回捞注册时自行 `setSchedule`，
 * 其余作业由事件或读者动作入队（定义在该次入队时给出，见 `enqueueIntelligencePipelineJobs`）。
 */
import type { HallStreamLanguage } from '@platform/agent-hall'
import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import type { JobRuntime } from '@platform/jobs'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

import type { IntelligenceArchiveService } from '../application/intelligenceArchiveService'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { IntelligenceReplayService } from '../application/intelligenceReplayService'
import type { IntelligenceTranslationService } from '../application/intelligenceTranslationService'
import type { RawRecordStore } from '../application/rawRecordStore'
import { enqueueIntelligencePipelineJobs } from '../application/enqueueIntelligencePipelineJobs'
import { registerRawRecordRecoveryJob } from '../application/rawRecordRecoveryJob'
import { createConfiguredProviderRegistry } from '../application/providerRegistry'
import {
  NO_SOURCE_COLLECTION_STREAM_LINE_DEPS,
  createSourceCollectionStreamLineDeps
} from '../application/sourceCollectionActor'
import {
  beginSourceCollectionStreamLine,
  type SourceCollectionStreamLineDeps
} from '../application/sourceCollectionStreamLine'
import { isDefillamaStablecoinRetiredPath } from '../application/sourceRetirementPolicy'
import { isZeroXRouterSource } from '../application/zeroXRouterSourcePolicy'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_REINDEX_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from '../contracts/jobIds'
import type { TranslateIntelligenceItemsJobInput } from '../schema/intelligenceTranslation'
import { INTELLIGENCE_RAW_RECORD_RECOVERY_JOB_TITLE } from './jobDefinitions'

/** 流水线入队时的作业标题（运行记录与定时任务页可见文案归装配方）。 */
export type IntelligencePipelineJobTitleOf = (handlerId: string) => string

export type IntelligenceNewsSentimentJobDeps = Readonly<{
  enrichItems: (input: { itemIds?: string[]; limit?: number }) => Promise<Readonly<{
    processed: number
    available: number
    tooShort: number
    failed: number
    skipped: number
  }>>
  scoreItems: (input: {
    itemIds?: string[]
    limit?: number
    rebuild?: boolean
    suppressArrivalNotices?: boolean
  }) => Promise<Readonly<{
    processed: number
    model: number
    rules: number
    skipped: number
    unjudged: number
  }>>
}>

export type CapitalConditionsRefreshLog = Readonly<{ level: 'info' | 'warn'; message: string }>

export type IntelligenceJobsDeps = Readonly<{
  pipeline: IntelligencePipeline
  archiveService?: Pick<IntelligenceArchiveService, 'compactSource'>
  replayService?: Pick<IntelligenceReplayService, 'replayWindow'>
  translationService?: Pick<IntelligenceTranslationService, 'translateItems'>
  newsSentiment?: IntelligenceNewsSentimentJobDeps
  capitalConditions?: Readonly<{
    refresh: () => Promise<unknown>
    /**
     * 稳定币刷新日志那一行归 funds-ledger（`readStablecoinRefreshState` /
     * `stablecoinRefreshLogMessage`）；data-sources 不 import 能力包，由装配方注入。
     */
    describeRefresh?: (refreshed: unknown) => CapitalConditionsRefreshLog
  }>
  etfFlowHistory?: Readonly<{ refresh: () => Promise<Readonly<{ state: string; reason?: string }>> }>
  fundingRateHistory?: Readonly<{ refresh: () => Promise<unknown> }>
  openInterest?: Readonly<{
    refresh: (input?: Readonly<{ log?: (entry: Readonly<{ level: 'warn'; message: string }>) => void | Promise<void> }>) => Promise<unknown>
  }>
  /** 定时回捞用它量队列长度；省略时回捞照常注册（不早退），不会静默关掉。 */
  rawRecordStore?: Pick<RawRecordStore, 'listUnprocessed'>
  /** 源 → 主代理人显示名（采集流水行用）；缺省不写流水行，不拿内部 id 冒充角色名。 */
  roleNameOf?: (actorKey: string, language: HallStreamLanguage) => string | undefined
  /** 采集流水依赖的完整注入口；给了就优先于 `roleNameOf`。 */
  collectionStreamLineDeps?: SourceCollectionStreamLineDeps
  /** 源定义读口（判 `provides` 里有没有 `etf-net-flow`）；缺省读当前注入的源注册表。 */
  sourceDefinitionOf?: (sourceId: string) => Readonly<{ provides?: readonly string[] }> | undefined
  /** 入队作业标题；缺省 `Intelligence <handler 后缀>`。 */
  jobTitleOf?: IntelligencePipelineJobTitleOf
  /** 定时回捞定义 id 覆盖（迁移期正常不传，由 productId 派生）。 */
  rawRecordRecoveryDefinitionId?: string
}>

function defaultJobTitleOf(handlerId: string): string {
  return `Intelligence ${handlerId.split('.').pop() ?? handlerId}`
}

function defaultSourceDefinitionOf(sourceId: string): Readonly<{ provides?: readonly string[] }> | undefined {
  return createConfiguredProviderRegistry().getSource(sourceId)
}

export function registerIntelligenceJobs(jobRuntime: JobRuntime, deps: IntelligenceJobsDeps): void {
  const { pipeline, archiveService, replayService, translationService } = deps
  const identity = {
    titleOf: deps.jobTitleOf ?? defaultJobTitleOf
  }
  const enqueueJobs = (runtime: Pick<JobRuntime, 'enqueueDefinition'>, jobIds: readonly string[], payload: Record<string, unknown>) =>
    enqueueIntelligencePipelineJobs(runtime, jobIds, payload, identity)
  const sourceDefinitionOf = deps.sourceDefinitionOf ?? defaultSourceDefinitionOf
  const streamLineDeps = deps.collectionStreamLineDeps
    ?? (deps.roleNameOf === undefined
      ? NO_SOURCE_COLLECTION_STREAM_LINE_DEPS
      : createSourceCollectionStreamLineDeps({ roleNameOf: deps.roleNameOf }))

  // 归一化不能只等「启动」或「该源有新记录」：采集全部命中去重时队列会整段停住（0.4.5 #44）。
  registerRawRecordRecoveryJob(jobRuntime, {
    normalizeRawRecords: (input) => pipeline.normalizeRawRecords(input),
    ...(deps.rawRecordStore === undefined
      ? {}
      : { pendingRawRecordCount: () => deps.rawRecordStore!.listUnprocessed().length })
  }, {
    definitionId: deps.rawRecordRecoveryDefinitionId ?? jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'recover-pending-raw-records'),
    title: INTELLIGENCE_RAW_RECORD_RECOVERY_JOB_TITLE,
    enqueueJobs
  })

  jobRuntime.registerHandler(INTELLIGENCE_COLLECT_SOURCE_JOB, async (payload, context) => {
    const input = payload as { sourceId: string; runId?: string }
    await context.log({ level: 'info', message: `Collecting source ${input.sourceId}.` })
    const runId = input.runId ?? context.jobRunId
    const collectionLog = beginSourceCollectionStreamLine({ sourceId: input.sourceId }, streamLineDeps)
    try {
      if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
        const refreshed = await deps.capitalConditions?.refresh()
        /**
         * 这一轮读到哪两天的数、写没写库、已结算那段被改了多少——**必须自己说出来**（2026-12-02）。
         * 日志正文归 funds-ledger 的刷新语义，经 `describeRefresh` 注入；它没注入时只写「读不到
         * 状态」，不猜成「没变」。
         */
        const entry = deps.capitalConditions?.describeRefresh?.(refreshed)
        await context.log(entry ?? { level: 'warn', message: 'Stablecoin refresh: state=unknown.' })
        collectionLog.finish()
        return
      }
      // 路由按「这个源声明了 etf-net-flow」走，不认具体 id：以后加源只改注册表声明。
      // 旧锚的分支留着只为过渡期——它 collection 落成 none 后不会再有作业。
      if (sourceDefinitionOf(input.sourceId)?.provides?.includes('etf-net-flow') === true || isZeroXRouterSource(input.sourceId)) {
        const refreshed = await deps.etfFlowHistory?.refresh()
        if (refreshed !== undefined) {
          await context.log({
            level: refreshed.state === 'unavailable' ? 'warn' : 'info',
            message: `ETF window refresh: ${refreshed.state}${refreshed.reason ? ` (${refreshed.reason})` : ''}.`
          })
        }
        collectionLog.finish()
        return
      }
      if (input.sourceId === 'binance-futures-positioning') {
        await deps.fundingRateHistory?.refresh()
        await deps.openInterest?.refresh({ log: context.log })
        collectionLog.finish()
        return
      }
      const sourceHadItems = pipeline.listItems().some((item) => item.sourceId === input.sourceId)
      const result = await pipeline.collectSource({
        sourceId: input.sourceId,
        runId
      })
      const { counts } = result
      await context.log({
        level: result.reasonCode === undefined ? 'info' : 'warn',
        message: `Collected ${input.sourceId}: ${counts.httpCalls} request(s), ${counts.fetchedBytes} byte(s), `
          + `${counts.parsed} parsed, ${counts.appended} new, ${counts.duplicates} duplicate`
          + (result.reasonCode === undefined ? '.' : `; ${result.reasonCode}: ${result.reason ?? ''}`)
          + (result.diagnostic === undefined ? '' : ` [${result.diagnostic}]`)
      })
      const empty = result.reasonCode === undefined && counts.httpCalls > 0 && counts.parsed === 0
        && result.emptyIsNormal !== true
      const reasonCode = result.reasonCode ?? (empty ? 'collect.empty' : undefined)
      const partialFailure = result.reasonCode === 'partial-failure' ? result.partialFailure : undefined
      await context.result?.({
        counts: partialFailure !== undefined
          ? {
              total: counts.parsed + partialFailure.failedCount,
              succeeded: counts.appended,
              failed: partialFailure.failedCount,
              skipped: counts.duplicates
            }
          : reasonCode === undefined
            ? { total: counts.parsed, succeeded: counts.appended, failed: 0, skipped: counts.duplicates }
            : { total: 1, succeeded: 0, failed: 1, skipped: 0 },
        ...(reasonCode === undefined ? {} : { reasonCode })
      })
      await enqueueJobs(jobRuntime, result.queuedJobs, {
        sourceId: input.sourceId,
        ...(sourceHadItems ? {} : { firstCollection: true })
      })
      if (reasonCode === undefined) {
        collectionLog.finish({ counts: result.counts })
      } else {
        collectionLog.fail({ counts: result.counts, reason: result.reason ?? reasonCode, reasonCode })
      }
    } catch (error) {
      collectionLog.fail({ reason: error instanceof Error ? error.message : String(error) })
      throw error
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB, async (payload, context) => {
    const input = payload as { sourceId?: string; limit?: number; newItemIds?: string[]; firstCollection?: boolean }
    const result = await pipeline.normalizeRawRecords(input)
    await enqueueJobs(jobRuntime, result.queuedJobs, {
      sourceId: input.sourceId,
      newItemIds: result.newItemIds,
      ...(result.backfillItemIds.length > 0 ? { backfillItemIds: result.backfillItemIds } : {}),
      ...(input.firstCollection ? { firstCollection: true } : {})
    })
    const level = result.failedCount > 0 || result.staleNewsCount > 0 || result.staleReceivedCount > 0
      ? 'warn'
      : 'info'
    await context.log({
      level,
      message: `Normalized pending raw records: ${result.processedCount} processed, ${result.failedCount} failed, `
        + `${result.staleNewsCount} news pending over 24h, ${result.staleReceivedCount} records pending over 24h.`
    })
  })

  jobRuntime.registerHandler(INTELLIGENCE_TRANSLATE_ITEMS_JOB, async (payload, context) => {
    if (!translationService) {
      await context.log({ level: 'warn', message: 'Translation service unavailable.' })
      return
    }
    const result = await translationService.translateItems(payload as TranslateIntelligenceItemsJobInput)
    await context.log({
      level: 'info',
      message: `Translated ${result.processed} item(s); ${result.failed} failed.`
    })
    if (result.counts) {
      await context.result?.({
        counts: result.counts,
        ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}),
        ...(result.reasons ? { reasons: result.reasons } : {})
      })
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_ARCHIVE_COMPACTION_JOB, async (payload, context) => {
    const input = payload as { sourceId: string; retentionMode?: 'compact' | 'balanced' | 'extended' }
    if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
      await context.log({ level: 'info', message: 'Archive skipped for retired source.' })
      return
    }
    if (!archiveService) {
      await context.log({ level: 'warn', message: 'Archive service unavailable.' })
      return
    }
    const result = await archiveService.compactSource({
      sourceId: input.sourceId,
      retentionMode: input.retentionMode ?? 'balanced'
    })
    await context.log({ level: 'info', message: `Compacted ${result.translationRemoved} translation records; raw payload archiving is retired.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_PARQUET_EXPORT_JOB, async (_payload, context) => {
    await context.log({ level: 'info', message: 'Parquet export skipped: not implemented in v1.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_PURGE_JOB, async (_payload, context) => {
    await context.log({ level: 'info', message: 'Purge skipped: explicit purge policy required.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REPLAY_WINDOW_JOB, async (payload, context) => {
    const input = payload as {
      sourceId: string
      from?: string
      to?: string
      rawRecordIds?: string[]
    }
    if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
      await context.log({ level: 'info', message: 'Replay skipped for retired source.' })
      return
    }
    if (!replayService) {
      await context.log({ level: 'warn', message: 'Replay service unavailable.' })
      return
    }
    const result = await replayService.replayWindow(input)
    await context.log({ level: 'info', message: `Replayed ${result.replayedCount} raw records.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REINDEX_JOB, async (payload, context) => {
    const input = payload as { sourceId?: string; limit?: number }
    await pipeline.normalizeRawRecords({ sourceId: input.sourceId, limit: input.limit ?? 100 })
    await pipeline.assessChangedItems({})
    await context.log({ level: 'info', message: 'Reindexed intelligence records.' })
  })
}
