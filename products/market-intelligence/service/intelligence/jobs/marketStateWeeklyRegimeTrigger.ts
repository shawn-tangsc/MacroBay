/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/analysis/marketStateWeeklyRegimeTrigger.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  WEEKLY_REGIME_ENVIRONMENT_NAMES,
  createWeeklyRegimeStarter,
  startScheduledWeeklyRegime,
  weeklyEnvironmentJudged,
  weeklyRegimeMergeKeyOf,
  type WeeklyConclusionText,
  type WeeklyRegimeDeps,
  type WeeklyRegimeOutcome,
  type WeeklyRegimeRequest
} from '@capabilities/market-watch'
