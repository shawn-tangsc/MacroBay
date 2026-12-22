import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/** 迁移期作业命名空间：统一取共享契约里的兼容常量（值仍是旧前缀）。 */
export const INTELLIGENCE_JOB_NAMESPACE = LEGACY_JOB_DEFINITION_NAMESPACE

/** 数据源/采集管线作业的 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const INTELLIGENCE_COLLECT_SOURCE_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collectSource')
export const INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'normalizeRawRecords')
export const INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'recoverPendingRawRecords')
export const INTELLIGENCE_TRANSLATE_ITEMS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'translateItems')
export const INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'assessChangedItems')
export const INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshSentimentAggregates')
export const INTELLIGENCE_REEVALUATE_CLUSTERS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'reevaluateClusters')
export const INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'reevaluateSentimentScopes')
export const INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'enrichNewsDocuments')
export const INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'scoreNewsSentiment')
export const INTELLIGENCE_ARCHIVE_COMPACTION_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'archiveCompaction')
export const INTELLIGENCE_PARQUET_EXPORT_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'parquetExport')
export const INTELLIGENCE_PURGE_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'purge')
export const INTELLIGENCE_REPLAY_WINDOW_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'replayWindow')
export const INTELLIGENCE_REINDEX_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'reindex')
/** 市场历史保留期执行作业（每日一轮 + 启动跑一次）。 */
export const MARKET_HISTORY_RETENTION_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'retain-market-history')

/** 一次源采集的作业定义 id：命名空间 `.collect` 加 `:<sourceId>`（迁移期旧字符串，零变化）。 */
export function sourceCollectJobDefinitionId(sourceId: string): string {
  return `${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect')}:${sourceId}`
}

/** 源采集的 live 流 worker id：命名空间 `.worker` 加 `:<sourceId>`。 */
export function sourceCollectWorkerId(sourceId: string): string {
  return `${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'worker')}:${sourceId}`
}

/** 一个来源都定位不到的一次性任务用这个来源段，而不是编一个来源名。 */
export const TRANSLATION_JOB_GLOBAL_SCOPE = 'global'

/** 翻译任务的来源级定义 id：`translateItems.<sourceId>`。 */
export function translationJobDefinitionId(sourceId: string | undefined): string {
  return `${INTELLIGENCE_TRANSLATE_ITEMS_JOB}.${sourceId || TRANSLATION_JOB_GLOBAL_SCOPE}`
}

/** 数据变化能触发的数据源类 handler（日报 id 归 briefing，由产品兼容层拼进总表）。 */
export const INTELLIGENCE_DATA_SOURCE_JOB_IDS = [
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB,
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_REINDEX_JOB
] as const

/**
 * 管线作业的归属能力（与各能力 manifest 的 jobs 声明一致）：
 * data-sources 负责采集/归一化/翻译/归档，intelligence 负责判读/评分/评估聚合。
 */
export const PIPELINE_JOB_CAPABILITY_IDS: Readonly<Record<string, string>> = Object.freeze({
  [INTELLIGENCE_COLLECT_SOURCE_JOB]: 'data-sources',
  [INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB]: 'data-sources',
  [INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB]: 'data-sources',
  [INTELLIGENCE_TRANSLATE_ITEMS_JOB]: 'data-sources',
  [INTELLIGENCE_ARCHIVE_COMPACTION_JOB]: 'data-sources',
  [INTELLIGENCE_PARQUET_EXPORT_JOB]: 'data-sources',
  [INTELLIGENCE_PURGE_JOB]: 'data-sources',
  [INTELLIGENCE_REPLAY_WINDOW_JOB]: 'data-sources',
  [INTELLIGENCE_REINDEX_JOB]: 'data-sources',
  [INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB]: 'intelligence',
  [INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB]: 'intelligence',
  [INTELLIGENCE_REEVALUATE_CLUSTERS_JOB]: 'intelligence',
  [INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB]: 'intelligence',
  [INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB]: 'intelligence',
  [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB]: 'intelligence'
})

export function capabilityIdOfPipelineJob(handlerId: string): string {
  return PIPELINE_JOB_CAPABILITY_IDS[handlerId] ?? 'data-sources'
}
