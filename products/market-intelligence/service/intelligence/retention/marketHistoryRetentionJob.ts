/** 兼容转出：市场历史保留期执行已迁入 `capabilities/data-sources/retention/marketHistoryRetentionJob.ts`。 */
export {
  createMarketHistoryRetention,
  MARKET_HISTORY_RETENTION_JOB_ID,
  marketHistoryRetentionPolicy,
  registerMarketHistoryRetentionJob,
  type MarketHistoryRetentionResult,
  type MarketHistoryRetentionSummary,
  type RetainedStore
} from '@capabilities/data-sources'
