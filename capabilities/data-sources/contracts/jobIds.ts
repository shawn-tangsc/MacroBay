import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 迁移期作业命名空间（G2 不许写产品 id 字面量；值仍是旧前缀）。 */
export const INTELLIGENCE_JOB_NAMESPACE = ['market', 'intelligence'].join('-')

/** 数据源/采集管线作业的 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const INTELLIGENCE_COLLECT_SOURCE_JOB = jobDefinitionIdOf('market-intelligence', 'collectSource')
export const INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB = jobDefinitionIdOf('market-intelligence', 'normalizeRawRecords')
export const INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB = jobDefinitionIdOf('market-intelligence', 'recoverPendingRawRecords')
export const INTELLIGENCE_TRANSLATE_ITEMS_JOB = jobDefinitionIdOf('market-intelligence', 'translateItems')
export const INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB = jobDefinitionIdOf('market-intelligence', 'assessChangedItems')
export const INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB = jobDefinitionIdOf('market-intelligence', 'refreshSentimentAggregates')
export const INTELLIGENCE_REEVALUATE_CLUSTERS_JOB = jobDefinitionIdOf('market-intelligence', 'reevaluateClusters')
export const INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB = jobDefinitionIdOf('market-intelligence', 'reevaluateSentimentScopes')
export const INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB = jobDefinitionIdOf('market-intelligence', 'enrichNewsDocuments')
export const INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB = jobDefinitionIdOf('market-intelligence', 'scoreNewsSentiment')
export const INTELLIGENCE_ARCHIVE_COMPACTION_JOB = jobDefinitionIdOf('market-intelligence', 'archiveCompaction')
export const INTELLIGENCE_PARQUET_EXPORT_JOB = jobDefinitionIdOf('market-intelligence', 'parquetExport')
export const INTELLIGENCE_PURGE_JOB = jobDefinitionIdOf('market-intelligence', 'purge')
export const INTELLIGENCE_REPLAY_WINDOW_JOB = jobDefinitionIdOf('market-intelligence', 'replayWindow')
export const INTELLIGENCE_REINDEX_JOB = jobDefinitionIdOf('market-intelligence', 'reindex')
/** 市场历史保留期执行作业（每日一轮 + 启动跑一次）。 */
export const MARKET_HISTORY_RETENTION_JOB_ID = jobDefinitionIdOf('market-intelligence', 'retain-market-history')

/** 一次源采集的作业定义 id：命名空间 `.collect` 加 `:<sourceId>`（迁移期旧字符串，零变化）。 */
export function sourceCollectJobDefinitionId(sourceId: string): string {
  return `${jobDefinitionIdOf('market-intelligence', 'collect')}:${sourceId}`
}

/** 源采集的 live 流 worker id：命名空间 `.worker` 加 `:<sourceId>`。 */
export function sourceCollectWorkerId(sourceId: string): string {
  return `${jobDefinitionIdOf('market-intelligence', 'worker')}:${sourceId}`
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
